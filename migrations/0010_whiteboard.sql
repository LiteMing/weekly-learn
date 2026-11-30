CREATE TABLE whiteboard_rooms (
  id TEXT PRIMARY KEY,
  owner_token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX whiteboard_room_expiry ON whiteboard_rooms(expires_at);
CREATE TABLE whiteboard_panels (
  room_id TEXT NOT NULL REFERENCES whiteboard_rooms(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL CHECK(slot BETWEEN 1 AND 3),
  student_id TEXT NOT NULL UNIQUE REFERENCES students(id) ON DELETE CASCADE,
  PRIMARY KEY(room_id,slot)
);
