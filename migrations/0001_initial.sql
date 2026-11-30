PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  alias TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0 CHECK(is_demo IN (0, 1))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK(role IN ('student', 'teacher')),
  student_id TEXT REFERENCES students(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS weeks (
  id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  week_id TEXT NOT NULL REFERENCES weeks(id),
  question_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL CHECK(attempt_no IN (1, 2)),
  answer TEXT NOT NULL,
  correct INTEGER NOT NULL CHECK(correct IN (0, 1)),
  duration_ms INTEGER NOT NULL,
  rapid INTEGER NOT NULL CHECK(rapid IN (0, 1)),
  created_at INTEGER NOT NULL,
  retry_after INTEGER NOT NULL,
  UNIQUE(student_id, week_id, question_id, attempt_no)
);
CREATE INDEX IF NOT EXISTS attempts_week ON attempts(week_id, student_id);
CREATE TABLE IF NOT EXISTS ai_usage (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(student_id, day)
);
CREATE TABLE IF NOT EXISTS writings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  week_id TEXT NOT NULL REFERENCES weeks(id),
  text TEXT NOT NULL,
  feedback TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('rules', 'ai')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_limits (
  bucket TEXT PRIMARY KEY,
  calls INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
