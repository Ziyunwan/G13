export function createWorker(html) {
  const json = (data, status = 200) => Response.json(data, {
    status, headers: { 'Cache-Control': 'no-store' }
  });
  const fail = (error, status) => json({ error }, status);
  const idPattern = /^[a-f0-9-]{36}$/i;
  async function handle(request, env) {
      const { pathname } = new URL(request.url);
      if (pathname === '/' && request.method === 'GET') {
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      const match = /^\/api\/(rooms|fans)\/([A-Z0-9]{6})\/(state|ideas|votes)$/.exec(pathname);
      if (!match) return fail('找不到頁面', 404);
      const [, section, code, action] = match;
      const fans = section === 'fans';
      const room = fans ? 'fans:' + code : code;
      try {
        if (request.method === 'GET' && action === 'state') {
          const { results: ideas } = await env.DB.prepare(
            'SELECT i.id, i.name, i.title, COUNT(v.voter) AS count FROM ideas i LEFT JOIN votes v ON v.idea_id=i.id WHERE i.room=? GROUP BY i.id ORDER BY count DESC, i.created ASC, i.id ASC'
          ).bind(room).all();
          return json({ ideas });
        }
        if (request.method !== 'POST' || action === 'state') return fail('不支援此操作', 405);
        const reader = request.body?.getReader();
        if (!reader) return fail('資料格式有誤', 400);
        let bytes = 0;
        let content = '';
        const decoder = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 4096) {
            await reader.cancel();
            return fail('內容太長', 413);
          }
          content += decoder.decode(value, { stream: true });
        }
        const body = JSON.parse(content + decoder.decode());
        if (!body || typeof body !== 'object') return fail('資料格式有誤', 400);
        if (action === 'ideas') {
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          let title = typeof body.title === 'string' ? body.title.trim() : '';
          if (fans) {
            const { group, bias, pick } = Object.fromEntries(['group','bias','pick'].map(key =>
              [key, typeof body[key] === 'string' ? body[key].trim() : '']));
            if (!group || group.length > 40 || !bias || bias.length > 40 || !pick || pick.length > 140) {
              return fail('請填寫團體、本命和入坑推薦', 400);
            }
            title = JSON.stringify({ group, bias, pick });
          }
          if (!name || name.length > 22 || !title || (!fans && title.length > 100)) return fail('請檢查暱稱及提案長度', 400);
          const { meta } = await env.DB.prepare(
            'INSERT INTO ideas (id, room, name, title, created) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM ideas WHERE room=?) < 100'
          ).bind(crypto.randomUUID(), room, name, title, Date.now(), room).run();
          if (!meta.changes) return fail('房間提案已達上限', 409);
        } else {
          if (typeof body.id !== 'string' || typeof body.voter !== 'string' ||
              !idPattern.test(body.id) || !idPattern.test(body.voter)) return fail('投票格式有誤', 400);
          const idea = await env.DB.prepare('SELECT id FROM ideas WHERE id=? AND room=?').bind(body.id, room).first();
          if (!idea) return fail('找不到提案', 404);
          await env.DB.prepare('INSERT OR IGNORE INTO votes (idea_id, voter) VALUES (?,?)').bind(body.id, body.voter).run();
        }
        return json({ ok: true });
      } catch (error) {
        if (error instanceof SyntaxError) return fail('資料格式有誤', 400);
        console.error(error);
        return fail('無法處理，請稍後再試', 500);
      }
  }
  return {
    async fetch(request, env) {
      const isFans = new URL(request.url).pathname.startsWith('/api/fans/');
      if (!isFans) return handle(request, env);
      const origin = request.headers.get('Origin');
      const allowed = 'https://ziyunwan.github.io';
      if (origin && origin !== allowed) return fail('不支援此來源', 403);
      const headers = {
        'Access-Control-Allow-Origin': allowed,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Vary': 'Origin'
      };
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      const result = await handle(request, env);
      for (const [key,value] of Object.entries(headers)) result.headers.set(key,value);
      return result;
    }
  };
}
