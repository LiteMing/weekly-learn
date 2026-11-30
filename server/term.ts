import { z } from "zod";
import { termPlanSchema } from "../shared/term";
import { json, readJson, type Env } from "./env";
import { activeTerm } from "./weeks";

// 调用方已校验教师会话。
export async function handleTeacherTerm(
  request: Request,
  env: Env,
  route: string,
): Promise<Response | null> {
  if (route === "GET /api/teacher/term")
    return json({ term: await activeTerm(env) });
  if (route === "POST /api/teacher/term") {
    const body = z
      .object({
        content: termPlanSchema,
        confirmed: z.literal(true),
        preview: z.boolean().optional(),
      })
      .parse(await readJson(request));
    const term = body.content;
    if (body.preview)
      return json({
        ok: true,
        term_id: term.term_id,
        weeks: term.weeks.length,
      });
    const now = Date.now();
    // 大纲不承载作答记录，允许同一 term_id 原地更新；周题库则始终不可覆盖。
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO term_plans(id,content,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at",
      ).bind(term.term_id, JSON.stringify(term), now, now),
      env.DB.prepare(
        "INSERT INTO settings(key,value) VALUES('active_term',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).bind(term.term_id),
    ]);
    return json({ ok: true, term_id: term.term_id }, 201);
  }
  return null;
}
