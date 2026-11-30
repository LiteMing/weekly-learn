-- Additive: original weekly attempts, first-answer statistics and scores stay intact.
CREATE TABLE practice_support (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  week_id TEXT NOT NULL REFERENCES weeks(id),
  question_id TEXT NOT NULL,
  reason TEXT CHECK(reason IN ('vocabulary','sentence','attention')),
  phase TEXT NOT NULL CHECK(phase IN ('reason','cards','bridge','queued','resolved')),
  word_index INTEGER NOT NULL DEFAULT 0,
  flipped INTEGER NOT NULL DEFAULT 0,
  bridge_index INTEGER NOT NULL DEFAULT 0,
  retry_after_count INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  last_request_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(student_id,week_id,question_id)
);
CREATE INDEX support_student_week ON practice_support(student_id,week_id,created_at);
CREATE TABLE practice_support_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  support_id TEXT NOT NULL REFERENCES practice_support(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('reason','flip','remember','bridge','retry')),
  answer TEXT NOT NULL,
  correct INTEGER,
  duration_ms INTEGER,
  response TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(student_id,request_id)
);
CREATE INDEX support_events_task ON practice_support_events(support_id,id);
CREATE TABLE robot_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  lesson_version INTEGER NOT NULL,
  step_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  program TEXT NOT NULL,
  result TEXT NOT NULL,
  correct INTEGER NOT NULL CHECK(correct IN (0,1)),
  duration_ms INTEGER NOT NULL CHECK(duration_ms BETWEEN 0 AND 86400000),
  created_at INTEGER NOT NULL,
  UNIQUE(student_id,request_id),
  FOREIGN KEY(column_id,lesson_id,lesson_version) REFERENCES column_lessons(column_id,id,version)
);
CREATE INDEX robot_run_step ON robot_runs(student_id,column_id,lesson_id,lesson_version,step_id,id);
