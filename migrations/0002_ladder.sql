CREATE TABLE ladder_banks (
  id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE ladder_seasons (
  id TEXT PRIMARY KEY,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  bank_content TEXT NOT NULL,
  settled_at INTEGER
);
CREATE TABLE ladder_entries (
  id TEXT NOT NULL UNIQUE,
  season_id TEXT NOT NULL REFERENCES ladder_seasons(id),
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  cohort TEXT NOT NULL CHECK(cohort IN ('demo','real')),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY(season_id, student_id)
);
CREATE TABLE ladder_previews (
  season_id TEXT NOT NULL REFERENCES ladder_seasons(id),
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(season_id, student_id, question_id)
);
CREATE TABLE ladder_tickets (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  season_id TEXT NOT NULL REFERENCES ladder_seasons(id),
  question_id TEXT NOT NULL,
  pool TEXT NOT NULL CHECK(pool IN ('core','preview','extension')),
  mode TEXT NOT NULL CHECK(mode IN ('practice','ranked')),
  day TEXT NOT NULL,
  question_content TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  submitted_at INTEGER,
  abandoned INTEGER NOT NULL DEFAULT 0 CHECK(abandoned IN (0,1)),
  answer TEXT,
  correct INTEGER CHECK(correct IN (0,1)),
  score INTEGER NOT NULL DEFAULT 0 CHECK(score IN (0,10,12,15))
);
CREATE UNIQUE INDEX ladder_one_open ON ladder_tickets(student_id) WHERE submitted_at IS NULL;
CREATE UNIQUE INDEX ladder_one_ranked_question ON ladder_tickets(student_id,season_id,question_id) WHERE mode='ranked';
CREATE INDEX ladder_daily ON ladder_tickets(student_id,day,mode);
CREATE INDEX ladder_season_scores ON ladder_tickets(season_id,student_id,mode);
CREATE TABLE ladder_rewards (
  season_id TEXT NOT NULL REFERENCES ladder_seasons(id),
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL CHECK(rank>0),
  rating INTEGER NOT NULL CHECK(rating>0),
  points INTEGER NOT NULL CHECK(points>0),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(season_id,student_id)
);
