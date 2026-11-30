import { z } from "zod";
import {
  robotProgramSchema,
  simulateRobot,
  type RobotRun,
  type RobotConfig,
} from "../shared/robot";
import type { ColumnLesson } from "../shared/columns";
import { ApiError, json, type Env } from "./env";
const schema = z
  .object({
    version: z.number().int().positive(),
    step_id: z.string(),
    request_id: z.string().uuid(),
    program: robotProgramSchema,
    duration_ms: z.number().int().min(0).max(86400000),
  })
  .strict();
type Row = {
  column_id: string;
  lesson_id: string;
  lesson_version: number;
  step_id: string;
  program: string;
  result: string;
  duration_ms: number;
};
export async function robotRuns(
  env: Env,
  studentId: string,
  columnId: string,
  lesson: ColumnLesson,
) {
  const rows = (
    await env.DB.prepare(
      "SELECT * FROM robot_runs WHERE student_id=? AND column_id=? AND lesson_id=? AND lesson_version=? ORDER BY id",
    )
      .bind(studentId, columnId, lesson.id, lesson.version)
      .all<Row>()
  ).results;
  const runs: Record<string, RobotRun> = {};
  for (const row of rows)
    runs[row.step_id] = {
      program: JSON.parse(row.program),
      result: JSON.parse(row.result),
    };
  return runs;
}
export async function submitRobot(
  raw: unknown,
  env: Env,
  studentId: string,
  columnId: string,
  lesson: ColumnLesson,
  stepId: string,
  config: RobotConfig,
) {
  const body = schema.parse(raw),
    encoded = JSON.stringify(body.program),
    now = Date.now();
  const check = (previous: Row | null) => {
    if (
      previous &&
      (previous.column_id !== columnId ||
        previous.lesson_id !== lesson.id ||
        previous.lesson_version !== lesson.version ||
        previous.step_id !== stepId ||
        previous.program !== encoded ||
        previous.duration_ms !== body.duration_ms)
    )
      throw new ApiError(409, "这次运行请求已用于其他指令");
    return previous;
  };
  const find = () =>
    env.DB.prepare(
      "SELECT * FROM robot_runs WHERE student_id=? AND request_id=?",
    )
      .bind(studentId, body.request_id)
      .first<Row>();
  const previous = check(await find());
  if (previous)
    return json({
      program: JSON.parse(previous.program),
      result: JSON.parse(previous.result),
      replayed: true,
    });
  if (!config.allow_repeat && body.program.some((c) => c.repeat !== 1))
    throw new ApiError(400, "本课先使用一步一格的指令");
  const result = simulateRobot(config, body.program);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO robot_runs(student_id,column_id,lesson_id,lesson_version,step_id,request_id,program,result,correct,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    ).bind(
      studentId,
      columnId,
      lesson.id,
      lesson.version,
      stepId,
      body.request_id,
      encoded,
      JSON.stringify(result),
      Number(result.correct),
      body.duration_ms,
      now,
    ),
    env.DB.prepare(
      `INSERT INTO column_step_progress(student_id,column_id,lesson_id,lesson_version,step_id,last_visited_at,completed_at,completion_source)
      SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM robot_runs WHERE student_id=? AND request_id=? AND column_id=? AND lesson_id=? AND lesson_version=? AND step_id=? AND program=? AND duration_ms=? AND correct=1)
      ON CONFLICT(student_id,column_id,lesson_id,lesson_version,step_id) DO UPDATE SET last_visited_at=MAX(column_step_progress.last_visited_at,excluded.last_visited_at),completed_at=COALESCE(column_step_progress.completed_at,excluded.completed_at),completion_source=COALESCE(column_step_progress.completion_source,excluded.completion_source)`,
    ).bind(
      studentId,
      columnId,
      lesson.id,
      lesson.version,
      stepId,
      now,
      now,
      "answer",
      studentId,
      body.request_id,
      columnId,
      lesson.id,
      lesson.version,
      stepId,
      encoded,
      body.duration_ms,
    ),
  ]);
  check(await find());
  return json({ program: body.program, result });
}
