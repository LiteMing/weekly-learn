-- Learning columns have their own content revisions and progress, independent of teaching weeks.
CREATE TABLE learning_columns (
  id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE column_lessons (
  column_id TEXT NOT NULL REFERENCES learning_columns(id),
  id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version >= 1),
  sort_order INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('draft','published')),
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(column_id,id,version)
);
CREATE TABLE column_step_progress (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  lesson_version INTEGER NOT NULL,
  step_id TEXT NOT NULL,
  last_visited_at INTEGER NOT NULL,
  completed_at INTEGER,
  completion_source TEXT CHECK(completion_source IN ('viewed','self','answer','reflection')),
  checked_at INTEGER,
  PRIMARY KEY(student_id,column_id,lesson_id,lesson_version,step_id),
  FOREIGN KEY(column_id,lesson_id,lesson_version) REFERENCES column_lessons(column_id,id,version)
);
CREATE INDEX column_progress_student ON column_step_progress(student_id,column_id,last_visited_at);
CREATE TABLE column_responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  lesson_version INTEGER NOT NULL,
  step_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  response_type TEXT NOT NULL CHECK(response_type IN ('answer','reflection')),
  answer TEXT NOT NULL,
  correct INTEGER CHECK(correct IN (0,1)),
  duration_ms INTEGER CHECK(duration_ms >= 0 AND duration_ms <= 86400000),
  created_at INTEGER NOT NULL,
  UNIQUE(student_id,request_id),
  FOREIGN KEY(column_id,lesson_id,lesson_version) REFERENCES column_lessons(column_id,id,version)
);
CREATE INDEX column_responses_lesson ON column_responses(student_id,column_id,lesson_id,lesson_version,step_id,id);
