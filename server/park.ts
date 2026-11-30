import { z } from "zod";
import { answersEqual, sameTokens } from "../shared/answers";
import {
  applyParkIntent,
  bilingualPlaceName,
  facilities,
  helpChecks,
  helpWords,
  intentSchema,
  scorePark,
  sentenceTokens,
  type ParkConfig,
  type ParkHelp,
  type ParkIntent,
  type ParkRanking,
  type ParkResponse,
  type ParkState,
  type Placement,
} from "../shared/park";
import type { ColumnLesson } from "../shared/columns";
import { ApiError, type Env } from "./env";

const base = z.object({
  version: z.number().int().positive(),
  step_id: z.string(),
  request_id: z.string().uuid(),
  expected_revision: z.number().int().min(0),
});
const commandSchema = base
  .extend({
    intent: intentSchema,
    tokens: z.array(z.string().min(1).max(80)).min(1).max(24),
    duration_ms: z.number().int().min(0).max(86400000),
  })
  .strict();
const helpSchema = base
  .extend({
    action: z.enum(["reason", "flip", "remember", "check"]),
    reason: z.enum(["vocabulary", "sentence", "attention"]).optional(),
    answer: z.string().max(100).optional(),
  })
  .strict();
type BoardRow = {
  revision: number;
  placements: string;
  score: number;
  moves: number;
  correct_commands: number;
  wrong_commands: number;
  completed: number;
  help: string | null;
  retry_intent: string | null;
};
type EventRow = { payload: string; response: string };
function stateFrom(row: BoardRow, config: ParkConfig): ParkState {
  const placements = JSON.parse(row.placements) as Placement[];
  return {
    revision: row.revision,
    placements,
    score: scorePark(placements),
    budget: config.budget,
    remaining:
      config.budget -
      placements.reduce((sum, p) => sum + facilities[p.facility].cost, 0),
    moves: row.moves,
    correct_commands: row.correct_commands,
    wrong_commands: row.wrong_commands,
    completed: Boolean(row.completed),
    help: row.help ? (JSON.parse(row.help) as ParkHelp) : null,
    retry_intent: row.retry_intent
      ? (JSON.parse(row.retry_intent) as ParkIntent)
      : null,
  };
}
export async function getParkState(
  env: Env,
  studentId: string,
  config: ParkConfig,
): Promise<ParkState> {
  const now = Date.now();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO park_boards(student_id,season_id,created_at,updated_at) VALUES(?,?,?,?)",
  )
    .bind(studentId, config.season_id, now, now)
    .run();
  const row = await env.DB.prepare(
    "SELECT * FROM park_boards WHERE student_id=? AND season_id=?",
  )
    .bind(studentId, config.season_id)
    .first<BoardRow>();
  if (!row) throw new ApiError(409, "游乐场还没准备好，请刷新重试");
  return stateFrom(row, config);
}
export async function submitPark(
  raw: unknown,
  action: "park-command" | "park-help",
  env: Env,
  studentId: string,
  columnId: string,
  lesson: ColumnLesson,
  stepId: string,
  config: ParkConfig,
): Promise<ParkResponse> {
  const body =
    action === "park-command"
      ? commandSchema.parse(raw)
      : helpSchema.parse(raw);
  const payload = JSON.stringify({
    columnId,
    lessonId: lesson.id,
    season: config.season_id,
    action,
    body,
  });
  const find = () =>
    env.DB.prepare(
      "SELECT payload,response FROM park_events WHERE student_id=? AND request_id=?",
    )
      .bind(studentId, body.request_id)
      .first<EventRow>();
  function replay(row: EventRow | null) {
    if (!row) return null;
    if (row.payload !== payload)
      throw new ApiError(409, "这次操作已经用于其他指令，请刷新后继续");
    return JSON.parse(row.response) as ParkResponse;
  }
  const previous = replay(await find());
  if (previous) return previous;
  const state = await getParkState(env, studentId, config);
  if (body.expected_revision !== state.revision)
    throw new ApiError(409, "布局有了更新，请刷新后继续");
  const oldScore = state.score.total;
  let correct = true,
    changed = false,
    message = "";
  let reason: ParkHelp["reason"] = null;
  if ("intent" in body) {
    if (state.help)
      throw new ApiError(409, "先看看刚才卡在哪里，再继续这条指令");
    if (
      state.retry_intent &&
      JSON.stringify(state.retry_intent) !== JSON.stringify(body.intent)
    )
      throw new ApiError(409, "先完成刚才的指令，再调整其他设施");
    let placements: Placement[];
    try {
      placements = applyParkIntent(
        state.placements,
        body.intent,
        config.budget,
      );
    } catch (e) {
      throw new ApiError(
        400,
        e instanceof Error ? e.message : "请选择有效位置",
      );
    }
    const expected = sentenceTokens(body.intent);
    if (!sameTokens(body.tokens, expected))
      throw new ApiError(400, "请使用这条指令提供的全部词块");
    correct = answersEqual(body.tokens, expected);
    if (correct) {
      state.placements = placements;
      state.score = scorePark(placements);
      state.remaining =
        config.budget -
        placements.reduce((sum, p) => sum + facilities[p.facility].cost, 0);
      state.correct_commands++;
      if (body.intent.action === "move") state.moves++;
      state.completed =
        state.completed || (placements.length >= 3 && state.moves >= 1);
      state.retry_intent = null;
      changed = true;
      message =
        body.intent.action === "build"
          ? `${bilingualPlaceName(facilities[body.intent.facility])}建好了！`
          : body.intent.action === "move"
            ? "布局已调整！"
            : "设施已拆除，建造币已退回";
    } else {
      state.wrong_commands++;
      state.help = {
        intent: body.intent,
        phase: "reason",
        reason: null,
        index: 0,
        flipped: false,
      };
      state.retry_intent = null;
      message = "刚才卡在哪里了？";
    }
  } else {
    const help = state.help;
    if (!help) throw new ApiError(409, "这条指令已经可以继续了，请刷新后继续");
    if (body.action === "reason" && help.phase === "reason") {
      if (!body.reason) throw new ApiError(400, "先选一下刚才卡在哪里");
      reason = body.reason;
      help.reason = body.reason;
      help.phase = body.reason === "vocabulary" ? "cards" : "check";
      help.index = 0;
      help.flipped = false;
    } else if (body.action === "flip" && help.phase === "cards")
      help.flipped = true;
    else if (body.action === "remember" && help.phase === "cards") {
      if (!help.flipped) throw new ApiError(400, "先翻开看一看词义");
      help.index++;
      help.flipped = false;
      if (help.index >= helpWords(help.intent).length) {
        state.help = null;
        state.retry_intent = help.intent;
      }
    } else if (body.action === "check" && help.phase === "check") {
      const checks = helpChecks(help.intent, help.reason === "attention"),
        check = checks[help.index];
      if (!check || !body.answer || !check.options.includes(body.answer))
        throw new ApiError(400, "请选择这道小题的选项");
      correct = body.answer === check.answer;
      if (correct) {
        help.index++;
        if (help.index >= checks.length) {
          state.help = null;
          state.retry_intent = help.intent;
        }
      } else {
        help.phase = "reason";
        help.reason = null;
        help.index = 0;
        message = "再看看这次卡在哪里";
      }
    } else throw new ApiError(409, "这一步已经有变化，请刷新后继续");
    if (!message)
      message = state.help ? "先把这一小步看清楚" : "现在回到刚才那句话";
  }
  state.revision++;
  const response: ParkResponse = {
    state,
    correct,
    changed,
    message,
    score_delta: state.score.total - oldScore,
  };
  const now = Date.now(),
    encoded = JSON.stringify(response);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE park_boards SET revision=?,placements=?,score=?,moves=?,correct_commands=?,wrong_commands=?,completed=?,help=?,retry_intent=?,last_request_id=?,updated_at=?
      WHERE student_id=? AND season_id=? AND revision=? AND NOT EXISTS(SELECT 1 FROM park_events WHERE student_id=? AND request_id=?)`,
    ).bind(
      state.revision,
      JSON.stringify(state.placements),
      state.score.total,
      state.moves,
      state.correct_commands,
      state.wrong_commands,
      Number(state.completed),
      state.help ? JSON.stringify(state.help) : null,
      state.retry_intent ? JSON.stringify(state.retry_intent) : null,
      body.request_id,
      now,
      studentId,
      config.season_id,
      body.expected_revision,
      studentId,
      body.request_id,
    ),
    env.DB.prepare(
      `INSERT OR IGNORE INTO park_events(student_id,season_id,request_id,payload,correct,reason,response,created_at)
      SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM park_boards WHERE student_id=? AND season_id=? AND revision=? AND last_request_id=?)`,
    ).bind(
      studentId,
      config.season_id,
      body.request_id,
      payload,
      Number(correct),
      reason,
      encoded,
      now,
      studentId,
      config.season_id,
      state.revision,
      body.request_id,
    ),
    env.DB.prepare(
      `INSERT INTO column_step_progress(student_id,column_id,lesson_id,lesson_version,step_id,last_visited_at,completed_at,completion_source)
      SELECT ?,?,?,?,?,?,?,'answer' WHERE EXISTS(SELECT 1 FROM park_events WHERE student_id=? AND request_id=? AND payload=? AND correct=1)
      AND EXISTS(SELECT 1 FROM park_boards WHERE student_id=? AND season_id=? AND completed=1)
      ON CONFLICT(student_id,column_id,lesson_id,lesson_version,step_id) DO UPDATE SET last_visited_at=MAX(column_step_progress.last_visited_at,excluded.last_visited_at),completed_at=COALESCE(column_step_progress.completed_at,excluded.completed_at),completion_source=COALESCE(column_step_progress.completion_source,excluded.completion_source)`,
    ).bind(
      studentId,
      columnId,
      lesson.id,
      lesson.version,
      stepId,
      now,
      now,
      studentId,
      body.request_id,
      payload,
      studentId,
      config.season_id,
    ),
  ]);
  const saved = replay(await find());
  if (!saved) throw new ApiError(409, "布局有了更新，请刷新后继续");
  return saved;
}

export async function parkRanking(
  env: Env,
  studentId: string,
  config: ParkConfig,
): Promise<ParkRanking> {
  const student = await env.DB.prepare(
    "SELECT is_demo,class_id FROM students WHERE id=?",
  )
    .bind(studentId)
    .first<{ is_demo: number; class_id: string | null }>();
  if (!student) throw new ApiError(404, "没有找到这个账号");
  let where: string, values: (string | number | null)[], scope: string;
  if (env.WHITEBOARD) {
    where =
      "s.id IN (SELECT student_id FROM whiteboard_panels WHERE room_id=?)";
    values = [env.WHITEBOARD.room_id];
    scope = "白板同场";
  } else {
    where =
      "s.is_demo=? AND s.class_id IS ? AND NOT EXISTS(SELECT 1 FROM whiteboard_panels wp WHERE wp.student_id=s.id)";
    values = [student.is_demo, student.class_id];
    const classRow = student.class_id
      ? await env.DB.prepare("SELECT name FROM classes WHERE id=?")
          .bind(student.class_id)
          .first<{ name: string }>()
      : null;
    scope = student.is_demo ? "演示榜" : classRow?.name || "同学榜";
  }
  const rows = (
    await env.DB.prepare(
      `SELECT s.id,s.alias,p.placements FROM park_boards p JOIN students s ON s.id=p.student_id
    WHERE p.season_id=? AND p.correct_commands>0 AND ${where}`,
    )
      .bind(config.season_id, ...values)
      .all<{ id: string; alias: string; placements: string }>()
  ).results
    .map(({ placements, ...student }) => ({
      ...student,
      score: scorePark(JSON.parse(placements) as Placement[]).total,
    }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  let rank = 0,
    lastScore: number | null = null;
  const all = rows.map((row, i) => {
    if (row.score !== lastScore) rank = i + 1;
    lastScore = row.score;
    return { ...row, rank, self: row.id === studentId };
  });
  const self = all.find((row) => row.self),
    own = self?.score ?? 0,
    higher = all.filter((row) => row.score > own);
  const entries = all.slice(0, 20);
  if (self && !entries.some((row) => row.self)) entries.push(self);
  return {
    scope,
    rank: self?.rank ?? null,
    needed: higher.length
      ? Math.min(...higher.map((row) => row.score)) - own + 1
      : null,
    entries,
  };
}
