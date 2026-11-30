-- Keep all prior scores, rowids and reward settlements. Repeated questions now
-- receive reduced credit; the one-open-ticket guard still prevents double issue.
DROP INDEX ladder_one_ranked_question;
CREATE INDEX ladder_question_history ON ladder_tickets(student_id,season_id,question_id);
ALTER TABLE ladder_tickets ADD COLUMN repeat_question INTEGER NOT NULL DEFAULT 0 CHECK(repeat_question IN (0,1));
ALTER TABLE ladder_tickets ADD COLUMN reward_base INTEGER CHECK(reward_base BETWEEN 0 AND 15);
