-- Preserve every existing ticket and its rowid ordering; expand score capacity
-- for combo bonuses. Historical scores are not recalculated.
CREATE TABLE ladder_tickets_combo (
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
  score INTEGER NOT NULL DEFAULT 0 CHECK(score BETWEEN 0 AND 38),
  base_score INTEGER NOT NULL DEFAULT 0,
  bonus_score INTEGER NOT NULL DEFAULT 0,
  streak_before INTEGER NOT NULL DEFAULT 0,
  streak_after INTEGER NOT NULL DEFAULT 0,
  multiplier_tenths INTEGER NOT NULL DEFAULT 10 CHECK(multiplier_tenths BETWEEN 10 AND 25)
);
INSERT INTO ladder_tickets_combo (
  rowid,id,student_id,season_id,question_id,pool,mode,day,question_content,
  issued_at,expires_at,submitted_at,abandoned,answer,correct,score,base_score
)
SELECT rowid,id,student_id,season_id,question_id,pool,mode,day,question_content,
  issued_at,expires_at,submitted_at,abandoned,answer,correct,score,score
FROM ladder_tickets;
DROP TABLE ladder_tickets;
ALTER TABLE ladder_tickets_combo RENAME TO ladder_tickets;
CREATE UNIQUE INDEX ladder_one_open ON ladder_tickets(student_id) WHERE submitted_at IS NULL;
CREATE UNIQUE INDEX ladder_one_ranked_question ON ladder_tickets(student_id,season_id,question_id) WHERE mode='ranked';
CREATE INDEX ladder_daily ON ladder_tickets(student_id,day,mode);
CREATE INDEX ladder_season_scores ON ladder_tickets(season_id,student_id,mode);
CREATE INDEX ladder_combo_latest ON ladder_tickets(student_id,season_id,mode);
