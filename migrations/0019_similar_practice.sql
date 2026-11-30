CREATE TABLE similar_question_jobs (
  id TEXT PRIMARY KEY,
  week_id TEXT NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  source_question_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','working','ready','failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
  available_at INTEGER NOT NULL,
  lease_until INTEGER NOT NULL DEFAULT 0,
  error_code TEXT CHECK(error_code IN ('provider','invalid_output')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(week_id,source_question_id)
);
CREATE INDEX similar_question_jobs_ready
  ON similar_question_jobs(status,available_at,created_at);

CREATE TABLE similar_questions (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE REFERENCES similar_question_jobs(id) ON DELETE CASCADE,
  week_id TEXT NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  source_question_id TEXT NOT NULL,
  content TEXT NOT NULL CHECK(json_valid(content)),
  created_at INTEGER NOT NULL,
  UNIQUE(week_id,source_question_id)
);
CREATE INDEX similar_questions_week ON similar_questions(week_id,created_at);

CREATE TABLE similar_practice_attempts (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES similar_questions(id) ON DELETE CASCADE,
  attempt_no INTEGER NOT NULL CHECK(attempt_no IN (1,2)),
  answer TEXT NOT NULL,
  correct INTEGER NOT NULL CHECK(correct IN (0,1)),
  duration_ms INTEGER NOT NULL CHECK(duration_ms BETWEEN 0 AND 86400000),
  request_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(student_id,question_id,attempt_no),
  UNIQUE(student_id,request_id)
);
CREATE INDEX similar_practice_student
  ON similar_practice_attempts(student_id,created_at DESC);
