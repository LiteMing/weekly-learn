CREATE TABLE teacher_student_names (
  student_id TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80)
);

CREATE INDEX attempts_dashboard_week ON attempts(week_id, question_id, student_id, attempt_no);
CREATE INDEX ladder_dashboard_season ON ladder_tickets(season_id, student_id, submitted_at)
  WHERE submitted_at IS NOT NULL AND abandoned=0;
