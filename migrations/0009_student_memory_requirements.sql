CREATE TABLE student_memory_requirements (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  week_id TEXT NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  card_ids TEXT NOT NULL CHECK(json_valid(card_ids) AND json_type(card_ids)='array'),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(student_id, week_id)
);
