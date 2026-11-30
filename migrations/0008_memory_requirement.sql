ALTER TABLE memory_progress ADD COLUMN passed_at INTEGER;
UPDATE memory_progress SET passed_at=reviewed_at WHERE status='known';
