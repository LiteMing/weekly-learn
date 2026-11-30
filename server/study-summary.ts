import type { StudySummary } from "../shared/types";
import { chinaCalendar } from "../shared/ladder";
import { studentColumnCounts } from "./columns";
import type { Env } from "./env";
import { rememberedWordCount } from "./memory";

export async function studySummary(
  env: Env,
  studentId: string,
  now = Date.now(),
): Promise<StudySummary> {
  const seasonId = chinaCalendar(now).seasonId;
  const [questions, words, columns] = await Promise.all([
    env.DB.prepare(
      `SELECT
        (SELECT COUNT(*) FROM (
          SELECT week_id,question_id FROM attempts WHERE student_id=?
          GROUP BY week_id,question_id
        )) AS weekly,
        (SELECT COUNT(*) FROM ladder_tickets WHERE student_id=?
          AND submitted_at IS NOT NULL AND answer IS NOT NULL AND abandoned=0) AS ladder,
        (SELECT COUNT(*) FROM (
          SELECT column_id,lesson_id,lesson_version,step_id FROM column_responses
          WHERE student_id=? AND response_type='answer'
          GROUP BY column_id,lesson_id,lesson_version,step_id
        )) AS columns,
        (SELECT COALESCE(SUM(score),0) FROM ladder_tickets WHERE student_id=?
          AND season_id=? AND mode='ranked' AND submitted_at IS NOT NULL
          AND answer IS NOT NULL AND abandoned=0) AS ladder_score`,
    )
      .bind(studentId, studentId, studentId, studentId, seasonId)
      .first<{
        weekly: number;
        ladder: number;
        columns: number;
        ladder_score: number;
      }>(),
    rememberedWordCount(env, studentId),
    studentColumnCounts(env, studentId),
  ]);
  return {
    questions: {
      weekly: questions?.weekly ?? 0,
      ladder: questions?.ladder ?? 0,
      columns: questions?.columns ?? 0,
      total:
        (questions?.weekly ?? 0) +
        (questions?.ladder ?? 0) +
        (questions?.columns ?? 0),
    },
    ladder: { season_id: seasonId, score: questions?.ladder_score ?? 0 },
    words,
    columns,
  };
}
