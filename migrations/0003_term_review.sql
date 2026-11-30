-- 学期大纲：只含编排，不含题目；同一 term_id 可随教学进度更新。
CREATE TABLE term_plans (
  id TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
-- 错点回访：独立于 attempts，不进入首次正确率、完成率与教师错题统计。
-- week_id 是作答时的当前周，source_week_id 是题目所在的周。
CREATE TABLE review_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  week_id TEXT NOT NULL REFERENCES weeks(id),
  source_week_id TEXT NOT NULL REFERENCES weeks(id),
  question_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL CHECK(attempt_no IN (1, 2)),
  answer TEXT NOT NULL,
  correct INTEGER NOT NULL CHECK(correct IN (0, 1)),
  created_at INTEGER NOT NULL,
  UNIQUE(student_id, week_id, source_week_id, question_id, attempt_no)
);
CREATE INDEX review_attempts_student ON review_attempts(student_id, week_id);
CREATE INDEX attempts_first ON attempts(student_id, attempt_no);
-- 教师端 AI 备课草稿的每日调用计数（北京时间自然日）。
CREATE TABLE teacher_ai_usage (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL DEFAULT 0
);
