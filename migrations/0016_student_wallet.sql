CREATE TABLE student_wallets (
  student_id TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL CHECK (balance >= 0),
  version INTEGER NOT NULL
);

CREATE TABLE student_wallet_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  source_key TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  created_at INTEGER NOT NULL,
  UNIQUE (student_id, kind, source_key)
);
CREATE INDEX student_wallet_history ON student_wallet_entries(student_id, id DESC);

CREATE TRIGGER wallet_apply_entry AFTER INSERT ON student_wallet_entries
BEGIN
  SELECT CASE WHEN COALESCE((SELECT balance FROM student_wallets WHERE student_id = NEW.student_id), 0) + NEW.amount < 0
    THEN RAISE(ABORT, 'insufficient wallet balance') END;
  INSERT INTO student_wallets(student_id, balance, version)
  VALUES (NEW.student_id, COALESCE((SELECT balance FROM student_wallets WHERE student_id = NEW.student_id), 0) + NEW.amount, NEW.id)
  ON CONFLICT(student_id) DO UPDATE SET balance = excluded.balance, version = excluded.version;
END;

INSERT INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
SELECT student_id, 'ladder_rank_reward', season_id, points, created_at
FROM ladder_rewards WHERE student_id NOT LIKE 'whiteboard:%' ORDER BY created_at, season_id;

CREATE TRIGGER wallet_ladder_rank_reward AFTER INSERT ON ladder_rewards
WHEN NEW.student_id NOT LIKE 'whiteboard:%'
BEGIN
  INSERT OR IGNORE INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  VALUES (NEW.student_id, 'ladder_rank_reward', NEW.season_id, NEW.points, NEW.created_at);
END;

CREATE TRIGGER wallet_ladder_answer AFTER UPDATE OF correct ON ladder_tickets
WHEN OLD.submitted_at IS NULL AND NEW.submitted_at IS NOT NULL AND NEW.abandoned = 0
  AND NEW.mode = 'ranked' AND NEW.correct = 1 AND NEW.student_id NOT LIKE 'whiteboard:%'
BEGIN
  INSERT OR IGNORE INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  VALUES (NEW.student_id, 'ladder_correct', NEW.id, 1, NEW.submitted_at);
  INSERT OR IGNORE INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  VALUES (NEW.student_id, 'ladder_first_win', date(NEW.submitted_at / 1000, 'unixepoch', '+8 hours'), 20, NEW.submitted_at);
END;

-- Both ordinary and guided corrections write a correct second attempt.
CREATE TRIGGER wallet_weekly_bonus AFTER INSERT ON attempts
WHEN NEW.correct = 1 AND NEW.student_id NOT LIKE 'whiteboard:%'
  AND NOT EXISTS (
    SELECT 1 FROM student_wallet_entries WHERE student_id = NEW.student_id AND source_key = NEW.week_id
      AND kind IN ('weekly_perfect', 'weekly_corrected')
  )
BEGIN
  INSERT OR IGNORE INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  SELECT NEW.student_id,
    CASE WHEN COUNT(*) = COUNT(NULLIF(first.correct, 0)) THEN 'weekly_perfect' ELSE 'weekly_corrected' END,
    NEW.week_id,
    CASE WHEN COUNT(*) = COUNT(NULLIF(first.correct, 0)) THEN 50 ELSE 30 END,
    NEW.created_at
  FROM weeks
  JOIN json_each(json_array(json_extract(weeks.content, '$.stage1_base'), json_extract(weeks.content, '$.stage2_grammar'))) AS stage
  JOIN json_each(stage.value) AS question
  LEFT JOIN attempts AS first ON first.student_id = NEW.student_id AND first.week_id = weeks.id
    AND first.question_id = json_extract(question.value, '$.id') AND first.attempt_no = 1
  LEFT JOIN attempts AS corrected ON corrected.student_id = NEW.student_id AND corrected.week_id = weeks.id
    AND corrected.question_id = first.question_id AND corrected.attempt_no = 2
  WHERE weeks.id = NEW.week_id
  HAVING COUNT(*) > 0 AND COUNT(*) = COUNT(CASE WHEN first.correct = 1 OR corrected.correct = 1 THEN 1 END);
END;
