ALTER TABLE attempts ADD COLUMN client_request_id TEXT;
CREATE UNIQUE INDEX attempts_client_request
  ON attempts(student_id,client_request_id) WHERE client_request_id IS NOT NULL;

CREATE TABLE memory_review_receipts (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  week_id TEXT NOT NULL REFERENCES weeks(id),
  card_id TEXT NOT NULL,
  meaning TEXT NOT NULL,
  writer TEXT NOT NULL,
  PRIMARY KEY(student_id,request_id)
);
