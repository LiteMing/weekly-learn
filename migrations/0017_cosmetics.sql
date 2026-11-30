CREATE TABLE cosmetic_draws (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price > 0),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, request_id),
  UNIQUE (student_id, item_id)
);

CREATE TABLE cosmetic_equipment (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  slot TEXT NOT NULL CHECK (slot IN ('theme', 'effect')),
  item_id TEXT NOT NULL,
  PRIMARY KEY (student_id, slot),
  FOREIGN KEY (student_id, item_id) REFERENCES cosmetic_draws(student_id, item_id) ON DELETE CASCADE
);

CREATE TRIGGER cosmetic_draw_debit AFTER INSERT ON cosmetic_draws
BEGIN
  INSERT INTO student_wallet_entries(student_id, kind, source_key, amount, created_at)
  VALUES (NEW.student_id, 'cosmetic_draw', NEW.request_id, -NEW.price, NEW.created_at);
END;
