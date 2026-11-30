import type { Week } from "../shared/content";
import { weeklyCompletion, type LearningPath } from "../shared/learning-path";
import type { Env } from "./env";
import { studentMemory } from "./memory";
import { memorySummary } from "../shared/memory";

export async function previewAccess(
  env: Env,
  studentId: string,
): Promise<boolean> {
  const student = await env.DB.prepare(
    "SELECT is_demo FROM students WHERE id=?",
  )
    .bind(studentId)
    .first<{ is_demo: number }>();
  return student?.is_demo === 1;
}

export async function learningPath(
  env: Env,
  studentId: string,
  week: Week,
): Promise<LearningPath> {
  const preview = await previewAccess(env, studentId);
  const memory = memorySummary(await studentMemory(env, studentId, week));
  const attempts = await env.DB.prepare(
    "SELECT question_id,correct,attempt_no,created_at FROM attempts WHERE student_id=? AND week_id=?",
  )
    .bind(studentId, week.week_id)
    .all<{
      question_id: string;
      correct: number;
      attempt_no: number;
      created_at: number;
    }>();
  const completion = weeklyCompletion(
    [...week.stage1_base, ...week.stage2_grammar].map((q) => q.id),
    attempts.results,
  );
  const ladder =
    completion.completed_at !== null
      ? await env.DB.prepare(
          "SELECT COUNT(*) AS done FROM ladder_tickets WHERE student_id=? AND submitted_at>=? AND abandoned=0 AND answer IS NOT NULL",
        )
          .bind(studentId, completion.completed_at)
          .first<{ done: number }>()
      : null;
  return {
    memory,
    week_id: week.week_id,
    week_done: completion.done,
    week_total: completion.total,
    ladder_done: ladder?.done || 0,
    preview_access: preview,
    ladder_unlocked:
      preview || (memory.unlocked && completion.completed_at !== null),
    review_unlocked:
      preview ||
      (memory.unlocked &&
        completion.completed_at !== null &&
        (ladder?.done || 0) > 0),
  };
}
