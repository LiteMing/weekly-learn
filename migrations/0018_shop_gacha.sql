CREATE TABLE student_cosmetics (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  acquired_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, item_id)
);

INSERT OR IGNORE INTO student_cosmetics(student_id, item_id, acquired_at)
SELECT student_id, item_id, created_at FROM cosmetic_draws;

-- Backfill ladder tier titles from any previously settled seasons.
INSERT OR IGNORE INTO student_cosmetics(student_id, item_id, acquired_at)
SELECT student_id,
  CASE
    WHEN rating >= 2000 THEN 'title-legend'
    WHEN rating >= 1000 THEN 'title-diamond'
    WHEN rating >= 500 THEN 'title-gold'
    WHEN rating >= 200 THEN 'title-silver'
    ELSE 'title-bronze'
  END,
  created_at
FROM ladder_rewards
WHERE student_id NOT LIKE 'whiteboard:%' AND rating > 0;

CREATE TABLE cosmetic_equipment_v2 (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  slot TEXT NOT NULL CHECK (slot IN ('theme', 'effect', 'title')),
  item_id TEXT NOT NULL,
  PRIMARY KEY (student_id, slot),
  FOREIGN KEY (student_id, item_id) REFERENCES student_cosmetics(student_id, item_id) ON DELETE CASCADE
);

INSERT INTO cosmetic_equipment_v2(student_id, slot, item_id)
SELECT student_id, slot, item_id FROM cosmetic_equipment;

DROP TABLE cosmetic_equipment;
ALTER TABLE cosmetic_equipment_v2 RENAME TO cosmetic_equipment;

CREATE TABLE shop_draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  reward_kind TEXT NOT NULL CHECK (reward_kind IN ('cosmetic', 'coins')),
  rarity TEXT NOT NULL CHECK (rarity IN ('N', 'R', 'SR', 'SSR')),
  item_id TEXT,
  coins_won INTEGER NOT NULL DEFAULT 0 CHECK (coins_won >= 0),
  price INTEGER NOT NULL CHECK (price > 0),
  pity_sr INTEGER NOT NULL DEFAULT 0 CHECK (pity_sr >= 0),
  pity_ssr INTEGER NOT NULL DEFAULT 0 CHECK (pity_ssr >= 0),
  created_at INTEGER NOT NULL,
  UNIQUE (student_id, request_id)
);

CREATE INDEX shop_draws_student_idx ON shop_draws(student_id, id DESC);

CREATE TRIGGER shop_draw_settle AFTER INSERT ON shop_draws
BEGIN
  INSERT INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  VALUES (NEW.student_id, 'cosmetic_draw', NEW.request_id, -NEW.price, NEW.created_at);

  INSERT INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  SELECT NEW.student_id, 'shop_coin_prize', NEW.request_id, NEW.coins_won, NEW.created_at
  WHERE NEW.coins_won > 0;

  INSERT OR IGNORE INTO student_cosmetics(student_id, item_id, acquired_at)
  SELECT NEW.student_id, NEW.item_id, NEW.created_at
  WHERE NEW.reward_kind = 'cosmetic' AND NEW.item_id IS NOT NULL;
END;

CREATE TABLE shop_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cosmetic_buy', 'mystery_gift', 'skin_wish')),
  item_id TEXT,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL CHECK (price > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'fulfilled')),
  created_at INTEGER NOT NULL,
  UNIQUE (student_id, request_id)
);

CREATE INDEX shop_orders_student_idx ON shop_orders(student_id, id DESC);
CREATE INDEX shop_orders_kind_idx ON shop_orders(kind, student_id);
CREATE INDEX student_wallet_entries_student_created_idx ON student_wallet_entries(student_id, created_at);

CREATE TRIGGER shop_order_settle AFTER INSERT ON shop_orders
BEGIN
  INSERT INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  VALUES (
    NEW.student_id,
    CASE NEW.kind
      WHEN 'cosmetic_buy' THEN 'shop_buy'
      WHEN 'mystery_gift' THEN 'shop_mystery'
      ELSE 'shop_wish'
    END,
    NEW.request_id,
    -NEW.price,
    NEW.created_at
  );

  INSERT OR IGNORE INTO student_cosmetics(student_id, item_id, acquired_at)
  SELECT NEW.student_id, NEW.item_id, NEW.created_at
  WHERE NEW.kind = 'cosmetic_buy' AND NEW.item_id IS NOT NULL;
END;

-- Enforce weekly 200 star-coin learning cap (Beijing Mon-Sun week) and grant ladder tier titles.
DROP TRIGGER IF EXISTS wallet_ladder_rank_reward;
CREATE TRIGGER wallet_ladder_rank_reward AFTER INSERT ON ladder_rewards
WHEN NEW.student_id NOT LIKE 'whiteboard:%'
BEGIN
  INSERT OR IGNORE INTO student_cosmetics(student_id, item_id, acquired_at)
  SELECT NEW.student_id,
    CASE
      WHEN NEW.rating >= 2000 THEN 'title-legend'
      WHEN NEW.rating >= 1000 THEN 'title-diamond'
      WHEN NEW.rating >= 500 THEN 'title-gold'
      WHEN NEW.rating >= 200 THEN 'title-silver'
      ELSE 'title-bronze'
    END,
    NEW.created_at
  WHERE NEW.rating > 0;

  INSERT OR IGNORE INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  SELECT NEW.student_id, 'ladder_rank_reward', NEW.season_id,
    MIN(NEW.points, 200 - COALESCE((
      SELECT SUM(amount) FROM student_wallet_entries
      WHERE student_id = NEW.student_id
        AND kind IN ('ladder_correct', 'ladder_first_win', 'weekly_perfect', 'weekly_corrected', 'ladder_rank_reward')
        AND date(created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
          = date(NEW.created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
    ), 0)),
    NEW.created_at
  WHERE NEW.points > 0
    AND COALESCE((
      SELECT SUM(amount) FROM student_wallet_entries
      WHERE student_id = NEW.student_id
        AND kind IN ('ladder_correct', 'ladder_first_win', 'weekly_perfect', 'weekly_corrected', 'ladder_rank_reward')
        AND date(created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
          = date(NEW.created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
    ), 0) < 200;
END;

DROP TRIGGER IF EXISTS wallet_ladder_answer;
CREATE TRIGGER wallet_ladder_answer AFTER UPDATE OF correct ON ladder_tickets
WHEN OLD.submitted_at IS NULL AND NEW.submitted_at IS NOT NULL AND NEW.abandoned = 0
  AND NEW.mode = 'ranked' AND NEW.correct = 1 AND NEW.student_id NOT LIKE 'whiteboard:%'
BEGIN
  INSERT OR IGNORE INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  SELECT NEW.student_id, 'ladder_first_win', date(NEW.submitted_at / 1000, 'unixepoch', '+8 hours'),
    MIN(20, 200 - COALESCE((
      SELECT SUM(amount) FROM student_wallet_entries
      WHERE student_id = NEW.student_id
        AND kind IN ('ladder_correct', 'ladder_first_win', 'weekly_perfect', 'weekly_corrected', 'ladder_rank_reward')
        AND date(created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
          = date(NEW.submitted_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
    ), 0)),
    NEW.submitted_at
  WHERE COALESCE((
    SELECT SUM(amount) FROM student_wallet_entries
    WHERE student_id = NEW.student_id
      AND kind IN ('ladder_correct', 'ladder_first_win', 'weekly_perfect', 'weekly_corrected', 'ladder_rank_reward')
      AND date(created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
        = date(NEW.submitted_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
  ), 0) < 200;

  INSERT OR IGNORE INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  SELECT NEW.student_id, 'ladder_correct', NEW.id, 1, NEW.submitted_at
  WHERE COALESCE((
    SELECT SUM(amount) FROM student_wallet_entries
    WHERE student_id = NEW.student_id
      AND kind IN ('ladder_correct', 'ladder_first_win', 'weekly_perfect', 'weekly_corrected', 'ladder_rank_reward')
      AND date(created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
        = date(NEW.submitted_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
  ), 0) < 200;
END;

DROP TRIGGER IF EXISTS wallet_weekly_bonus;
CREATE TRIGGER wallet_weekly_bonus AFTER INSERT ON attempts
WHEN NEW.correct = 1 AND NEW.student_id NOT LIKE 'whiteboard:%'
  AND NOT EXISTS (
    SELECT 1 FROM student_wallet_entries WHERE student_id = NEW.student_id AND source_key = NEW.week_id
      AND kind IN ('weekly_perfect', 'weekly_corrected')
  )
BEGIN
  INSERT OR IGNORE INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  SELECT NEW.student_id, bonus.kind, NEW.week_id,
    MIN(bonus.base_amount, 200 - COALESCE((
      SELECT SUM(amount) FROM student_wallet_entries
      WHERE student_id = NEW.student_id
        AND kind IN ('ladder_correct', 'ladder_first_win', 'weekly_perfect', 'weekly_corrected', 'ladder_rank_reward')
        AND date(created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
          = date(NEW.created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
    ), 0)),
    NEW.created_at
  FROM (
    SELECT
      CASE WHEN COUNT(*) = COUNT(NULLIF(first.correct, 0)) THEN 'weekly_perfect' ELSE 'weekly_corrected' END AS kind,
      CASE WHEN COUNT(*) = COUNT(NULLIF(first.correct, 0)) THEN 50 ELSE 30 END AS base_amount
    FROM weeks
    JOIN json_each(json_array(json_extract(weeks.content, '$.stage1_base'), json_extract(weeks.content, '$.stage2_grammar'))) AS stage
    JOIN json_each(stage.value) AS question
    LEFT JOIN attempts AS first ON first.student_id = NEW.student_id AND first.week_id = weeks.id
      AND first.question_id = json_extract(question.value, '$.id') AND first.attempt_no = 1
    LEFT JOIN attempts AS corrected ON corrected.student_id = NEW.student_id AND corrected.week_id = weeks.id
      AND corrected.question_id = first.question_id AND corrected.attempt_no = 2
    WHERE weeks.id = NEW.week_id
    HAVING COUNT(*) > 0 AND COUNT(*) = COUNT(CASE WHEN first.correct = 1 OR corrected.correct = 1 THEN 1 END)
  ) AS bonus
  WHERE COALESCE((
    SELECT SUM(amount) FROM student_wallet_entries
    WHERE student_id = NEW.student_id
      AND kind IN ('ladder_correct', 'ladder_first_win', 'weekly_perfect', 'weekly_corrected', 'ladder_rank_reward')
      AND date(created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
        = date(NEW.created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
  ), 0) < 200;
END;
