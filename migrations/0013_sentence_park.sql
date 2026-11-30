CREATE TABLE park_boards (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  season_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  placements TEXT NOT NULL DEFAULT '[]',
  moves INTEGER NOT NULL DEFAULT 0,
  correct_commands INTEGER NOT NULL DEFAULT 0,
  wrong_commands INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  help TEXT,
  retry_intent TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  last_request_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(student_id,season_id)
);
CREATE INDEX park_season_score ON park_boards(season_id,score DESC);
CREATE TABLE park_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  correct INTEGER,
  reason TEXT CHECK(reason IN ('vocabulary','sentence','attention')),
  response TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(student_id,request_id),
  FOREIGN KEY(student_id,season_id) REFERENCES park_boards(student_id,season_id) ON DELETE CASCADE
);
CREATE INDEX park_events_student ON park_events(student_id,season_id,id);
