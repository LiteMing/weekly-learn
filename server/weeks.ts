import { weekSchema, type Week } from "../shared/content";
import { parsePlannedWeeks } from "../shared/calendar";
import { termPlanSchema, type TermPlan } from "../shared/term";
import { ApiError, type Env } from "./env";

export async function publishedWeeks(env: Env): Promise<Week[]> {
  const rows = await env.DB.prepare(
    "SELECT content FROM weeks ORDER BY created_at,id",
  ).all<{ content: string }>();
  return rows.results.map((row) => weekSchema.parse(JSON.parse(row.content)));
}
export async function calendarContent(env: Env) {
  const [published, draft] = await Promise.all([
    publishedWeeks(env),
    env.DB.prepare(
      "SELECT value FROM settings WHERE key='planned_weeks'",
    ).first<{ value: string }>(),
  ]);
  return { published, planned: parsePlannedWeeks(draft?.value) };
}
export async function activeWeek(env: Env): Promise<Week> {
  const row = await env.DB.prepare(
    "SELECT content FROM weeks WHERE id=(SELECT value FROM settings WHERE key='active_week')",
  ).first<{ content: string }>();
  if (!row) throw new ApiError(404, "还没有发布周计划，请老师先导入题库");
  return weekSchema.parse(JSON.parse(row.content));
}
export async function activeTerm(env: Env): Promise<TermPlan | null> {
  const row = await env.DB.prepare(
    "SELECT content FROM term_plans WHERE id=(SELECT value FROM settings WHERE key='active_term')",
  ).first<{ content: string }>();
  return row ? termPlanSchema.parse(JSON.parse(row.content)) : null;
}
