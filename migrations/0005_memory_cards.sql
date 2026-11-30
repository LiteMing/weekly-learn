CREATE TABLE memory_decks (
  week_id TEXT PRIMARY KEY REFERENCES weeks(id),
  bank_id TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE memory_progress (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  week_id TEXT NOT NULL REFERENCES memory_decks(week_id),
  card_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('again', 'known')),
  reviewed_at INTEGER NOT NULL,
  PRIMARY KEY(student_id, week_id, card_id)
);
