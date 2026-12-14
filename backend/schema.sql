CREATE TABLE ideas (id TEXT PRIMARY KEY, room TEXT NOT NULL, name TEXT NOT NULL, title TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX ideas_by_room ON ideas (room, created);
CREATE TABLE votes (idea_id TEXT NOT NULL, voter TEXT NOT NULL, PRIMARY KEY (idea_id, voter));
