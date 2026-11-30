import { z } from "zod";
import rawBank from "../content/ladder-bank.json";
import rawBoardBank from "../content/whiteboard-ladder.json";
import {
  chinaCalendar,
  comboScore,
  ladderBankSchema,
  ladderQuestionSchema,
  poolSchema,
  POOLS,
  questionBaseScore,
  publicLadderQuestion,
  ladderTitles,
  rankProgress,
  tierReward,
  type LadderAnswer,
  type LadderComboState,
  type LadderBank,
  type LadderOverview,
  type LadderQuestion,
  type LadderRow,
  type LadderTicket,
  type PlayMode,
  type Pool,
  type TitleId,
  type WhiteboardLadderSnapshot,
} from "../shared/ladder";
import { session, teacherAccess } from "./auth";
import { ApiError, json, readJson, type Env } from "./env";
import {
  sealAnswer,
  sealSalt,
  type LadderSealPayload,
} from "../shared/answer-seal";
import { answerSchema, answersEqual, validAnswer } from "../shared/answers";
import { requireMemory } from "./memory";
import { activeWeek } from "./weeks";

const defaultBank = ladderBankSchema.parse(rawBank);
const boardBank = ladderBankSchema.parse(rawBoardBank);
type Season = {
  id: string;
  starts_at: number;
  ends_at: number;
  bank_content: string;
  settled_at: number | null;
};
type Ticket = {
  id: string;
  student_id: string;
  season_id: string;
  question_id: string;
  pool: Pool;
  mode: PlayMode;
  day: string;
  question_content: string;
  issued_at: number;
  expires_at: number;
  submitted_at: number | null;
  abandoned: number;
  answer: string | null;
  correct: number | null;
  score: number;
  base_score: number;
  bonus_score: number;
  streak_before: number;
  streak_after: number;
  multiplier_tenths: number;
  repeat_question: number;
  reward_base: number | null;
};
type Ranked = {
  entry_id: string;
  student_id: string;
  alias: string;
  equipped_title: string | null;
  rating: number;
  answered: number;
  correct: number;
  rank: number;
  best_streak: number;
};

// First-answer score is authoritative in D1; speed and browser-reported scores are never used.
const scoresSql = `SELECT e.id AS entry_id,e.student_id,e.cohort,s.alias,
  eq.item_id AS equipped_title,
  COALESCE(SUM(t.score),0) AS rating,
  SUM(CASE WHEN t.submitted_at IS NOT NULL AND t.abandoned=0 THEN 1 ELSE 0 END) AS answered,
  COALESCE(SUM(CASE WHEN t.abandoned=0 THEN t.correct ELSE 0 END),0) AS correct,
  COALESCE(MAX(t.streak_after),0) AS best_streak
  FROM ladder_entries e JOIN students s ON s.id=e.student_id
  LEFT JOIN cosmetic_equipment eq ON eq.student_id=e.student_id AND eq.slot='title'
  LEFT JOIN ladder_tickets t ON t.student_id=e.student_id AND t.season_id=e.season_id AND t.mode='ranked'
  WHERE e.season_id=? AND e.active=1 GROUP BY e.id,e.student_id,e.cohort,s.alias,eq.item_id`;

export async function settleExpiredSeasons(env: Env, now: number) {
  const expired = await env.DB.prepare(
    "SELECT id FROM ladder_seasons WHERE ends_at<=? AND settled_at IS NULL AND id NOT LIKE 'whiteboard-%' ORDER BY ends_at LIMIT 12",
  )
    .bind(now)
    .all<{ id: string }>();
  for (const season of expired.results) {
    // Snapshot rewards and mark the period closed in one transaction. Unique keys make retries safe.
    await env.DB.batch([
      env.DB.prepare(
        `WITH scores AS (${scoresSql}), positions AS (
        SELECT student_id,rating,RANK() OVER(PARTITION BY cohort ORDER BY rating DESC) AS position
        FROM scores WHERE rating>0)
        INSERT OR IGNORE INTO ladder_rewards(season_id,student_id,rank,rating,points,created_at)
        SELECT ?,student_id,position,rating,
          CASE WHEN rating>=2000 THEN 120 WHEN rating>=1000 THEN 80 WHEN rating>=500 THEN 60 WHEN rating>=200 THEN 40 ELSE 20 END,?
        FROM positions`,
      ).bind(season.id, season.id, now),
      env.DB.prepare(
        "UPDATE ladder_seasons SET settled_at=? WHERE id=? AND settled_at IS NULL AND ends_at<=?",
      ).bind(now, season.id, now),
    ]);
  }
}
async function configuredBank(env: Env): Promise<LadderBank> {
  const saved = await env.DB.prepare(
    "SELECT content FROM ladder_banks WHERE id=(SELECT value FROM settings WHERE key='next_ladder_bank')",
  ).first<{ content: string }>();
  return saved
    ? ladderBankSchema.parse(JSON.parse(saved.content))
    : defaultBank;
}
async function currentSeason(env: Env, now: number): Promise<Season> {
  if (env.WHITEBOARD) {
    const room = env.WHITEBOARD;
    const id = `whiteboard-${room.room_id}`;
    const existing = await env.DB.prepare(
      "SELECT * FROM ladder_seasons WHERE id=?",
    )
      .bind(id)
      .first<Season>();
    if (existing) return existing;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO ladder_seasons(id,starts_at,ends_at,bank_content) VALUES(?,?,?,?)",
    )
      .bind(
        id,
        room.created_at,
        room.expires_at,
        JSON.stringify(await configuredBank(env)),
      )
      .run();
    return (await env.DB.prepare("SELECT * FROM ladder_seasons WHERE id=?")
      .bind(id)
      .first<Season>())!;
  }
  await settleExpiredSeasons(env, now);
  const calendar = chinaCalendar(now);
  let season = await env.DB.prepare("SELECT * FROM ladder_seasons WHERE id=?")
    .bind(calendar.seasonId)
    .first<Season>();
  if (!season) {
    const bank = await configuredBank(env);
    await env.DB.prepare(
      "INSERT OR IGNORE INTO ladder_seasons(id,starts_at,ends_at,bank_content) VALUES(?,?,?,?)",
    )
      .bind(
        calendar.seasonId,
        calendar.start,
        calendar.end,
        JSON.stringify(bank),
      )
      .run();
    season = await env.DB.prepare("SELECT * FROM ladder_seasons WHERE id=?")
      .bind(calendar.seasonId)
      .first<Season>();
  }
  if (!season) throw new ApiError(503, "天梯暂时未准备好，请稍后再试");
  return season;
}
async function expireTickets(env: Env, studentId: string, now: number) {
  await env.DB.prepare(
    "UPDATE ladder_tickets SET submitted_at=?,abandoned=1 WHERE student_id=? AND submitted_at IS NULL AND expires_at<=?",
  )
    .bind(now, studentId, now)
    .run();
}
async function activeTicket(env: Env, studentId: string) {
  let ticket = await env.DB.prepare(
    "SELECT * FROM ladder_tickets WHERE student_id=? AND submitted_at IS NULL",
  )
    .bind(studentId)
    .first<Ticket>();
  if (!ticket || (ticket.mode === "ranked" && ticket.reward_base !== null))
    return ticket;
  const member = await env.DB.prepare(
    "SELECT active FROM ladder_entries WHERE student_id=? AND season_id=?",
  )
    .bind(studentId, ticket.season_id)
    .first<{ active: number }>();
  if (!member?.active) return ticket;
  // Continue old free-practice tabs as scored attempts, without touching any
  // submitted history. Exclude this open ticket from its own exposure check.
  const seen = await env.DB.prepare(
    `SELECT 1 AS seen WHERE EXISTS(SELECT 1 FROM ladder_tickets WHERE student_id=? AND season_id=? AND question_id=? AND id<>?)
    OR EXISTS(SELECT 1 FROM ladder_previews WHERE student_id=? AND season_id=? AND question_id=?)`,
  )
    .bind(
      studentId,
      ticket.season_id,
      ticket.question_id,
      ticket.id,
      studentId,
      ticket.season_id,
      ticket.question_id,
    )
    .first();
  const updated = await env.DB.prepare(
    `UPDATE ladder_tickets SET mode='ranked',repeat_question=?,reward_base=?
    WHERE id=? AND student_id=? AND submitted_at IS NULL AND (reward_base IS NULL OR mode='practice')
    AND EXISTS(SELECT 1 FROM ladder_entries WHERE student_id=? AND season_id=? AND active=1) RETURNING *`,
  )
    .bind(
      seen ? 1 : 0,
      questionBaseScore(ticket.pool, Boolean(seen)),
      ticket.id,
      studentId,
      studentId,
      ticket.season_id,
    )
    .first<Ticket>();
  return (
    updated ||
    (await env.DB.prepare("SELECT * FROM ladder_tickets WHERE id=?")
      .bind(ticket.id)
      .first<Ticket>())
  );
}
type ComboRow = { mode: PlayMode; best: number; current: number };
function comboQuery(env: Env, studentId: string, seasonId: string) {
  return env.DB.prepare(
    `SELECT m.mode,MAX(m.streak_after) AS best,
    (SELECT previous.streak_after FROM ladder_tickets previous
     WHERE previous.student_id=m.student_id AND previous.season_id=m.season_id
     AND previous.mode=m.mode AND previous.submitted_at IS NOT NULL
     ORDER BY previous.rowid DESC LIMIT 1) AS current
    FROM ladder_tickets m WHERE m.student_id=? AND m.season_id=?
    AND m.submitted_at IS NOT NULL GROUP BY m.mode`,
  ).bind(studentId, seasonId);
}
function comboView(rows: ComboRow[]): LadderComboState {
  const state: LadderComboState = {
    ranked: { current: 0, best: 0 },
    practice: { current: 0, best: 0 },
  };
  for (const row of rows)
    state[row.mode] = { current: row.current, best: row.best };
  return state;
}
async function comboState(env: Env, studentId: string, seasonId: string) {
  const { results } = await comboQuery(
    env,
    studentId,
    seasonId,
  ).all<ComboRow>();
  return comboView(results);
}
function ticketView(ticket: Ticket, streak = 0): LadderTicket {
  const q = ladderQuestionSchema.parse(JSON.parse(ticket.question_content));
  return {
    id: ticket.id,
    server_now: Date.now(),
    mode: ticket.mode,
    question: publicLadderQuestion(q),
    seal: sealAnswer<LadderSealPayload>(
      ticket.season_id,
      ticket.id,
      q.answer,
      {
        a: q.answer,
        e: q.explanation,
      },
      sealSalt(ticket.student_id, ticket.season_id, ticket.id),
    ),
    expires_at: ticket.expires_at,
    issued_at: ticket.issued_at,
    repeat_question: Boolean(ticket.repeat_question),
    base_score:
      ticket.mode === "ranked"
        ? (ticket.reward_base ?? POOLS[q.pool].score)
        : 0,
    potential_score:
      ticket.mode === "ranked"
        ? comboScore(ticket.reward_base ?? POOLS[q.pool].score, streak + 1)
            .score
        : 0,
  };
}
async function exposures(env: Env, studentId: string, seasonId: string) {
  const result = await env.DB.prepare(
    "SELECT question_id FROM ladder_previews WHERE student_id=? AND season_id=? UNION SELECT question_id FROM ladder_tickets WHERE student_id=? AND season_id=?",
  )
    .bind(studentId, seasonId, studentId, seasonId)
    .all<{ question_id: string }>();
  return new Set(result.results.map((q) => q.question_id));
}
function standingsQuery(env: Env, seasonId: string, cohort: "real" | "demo") {
  return env.DB.prepare(
    `WITH scores AS (${scoresSql}) SELECT *,CASE WHEN rating>0 THEN RANK() OVER(ORDER BY rating DESC) ELSE 0 END AS rank FROM scores WHERE cohort=? ORDER BY rating DESC,entry_id`,
  ).bind(seasonId, cohort);
}
function standingsView(
  results: Ranked[],
  studentId: string | null,
  potential = 0,
  rewards = true,
) {
  const publicRow = (row: Ranked): LadderRow => ({
    entry_id: row.entry_id,
    is_me: row.student_id === studentId,
    alias: row.alias,
    equipped_title:
      row.equipped_title && row.equipped_title in ladderTitles
        ? (row.equipped_title as TitleId)
        : null,
    rating: row.rating,
    answered: row.answered,
    correct: row.correct,
    rank: row.rank,
    projected_reward: rewards ? tierReward(row.rating) : 0,
    best_streak: row.best_streak,
  });
  const me = results.find((row) => row.student_id === studentId);
  return {
    leaderboard: results.slice(0, 20).map(publicRow),
    participants: results.length,
    me: me ? publicRow(me) : null,
    rank_progress: me
      ? rankProgress(
          me.rating,
          results
            .filter((row) => row.student_id !== studentId)
            .map((row) => row.rating),
          potential,
        )
      : null,
  };
}
async function standings(
  env: Env,
  seasonId: string,
  studentId: string | null,
  cohort: "real" | "demo",
  potential = 0,
) {
  const { results } = await standingsQuery(env, seasonId, cohort).all<Ranked>();
  return standingsView(results, studentId, potential, !env.WHITEBOARD);
}
async function overview(
  env: Env,
  season: Season,
  studentId: string | null,
  cohort: "demo" | "real",
  teacher = false,
): Promise<LadderOverview> {
  const now = Date.now();
  if (studentId) await expireTickets(env, studentId, now);
  const bank = ladderBankSchema.parse(JSON.parse(season.bank_content));
  const member = studentId
    ? await env.DB.prepare(
        "SELECT active FROM ladder_entries WHERE season_id=? AND student_id=?",
      )
        .bind(season.id, studentId)
        .first<{ active: number }>()
    : null;
  const joined = Boolean(member?.active);
  const wallet = studentId
    ? await env.DB.prepare(
        "SELECT season_id,rank,rating,points FROM ladder_rewards WHERE student_id=? ORDER BY created_at DESC,season_id DESC",
      )
        .bind(studentId)
        .all<{
          season_id: string;
          rank: number;
          rating: number;
          points: number;
        }>()
    : null;
  const daily = studentId
    ? await env.DB.prepare(
        "SELECT COUNT(*) AS used FROM ladder_tickets WHERE student_id=? AND day=? AND mode='ranked'",
      )
        .bind(studentId, chinaCalendar(now).day)
        .first<{ used: number }>()
    : null;
  const seen = studentId
    ? await exposures(env, studentId, season.id)
    : new Set<string>();
  const active = studentId ? await activeTicket(env, studentId) : null;
  const combo = studentId
    ? await comboState(env, studentId, season.id)
    : { ranked: { current: 0, best: 0 }, practice: { current: 0, best: 0 } };
  const view = active ? ticketView(active, combo[active.mode].current) : null;
  const board = await standings(
    env,
    season.id,
    studentId,
    cohort,
    view?.potential_score,
  );
  return {
    season: {
      id: season.id,
      starts_at: season.starts_at,
      ends_at: season.ends_at,
      bank_title: bank.title,
      source_status: bank.source_status,
      source_reference: bank.source_reference,
    },
    joined,
    cohort,
    daily_used: daily?.used || 0,
    daily_limit: null,
    pools: (Object.keys(POOLS) as Pool[]).map((pool) => ({
      pool,
      total: bank.questions.filter((q) => q.pool === pool).length,
      eligible: bank.questions.filter((q) => q.pool === pool && !seen.has(q.id))
        .length,
    })),
    ...board,
    leaderboard: teacher || joined ? board.leaderboard : [],
    rank_progress: joined ? board.rank_progress : null,
    points: wallet?.results.reduce((n, r) => n + r.points, 0) || 0,
    rewards: wallet?.results || [],
    active_ticket: view && { ...view, server_now: Date.now() },
    combo,
  };
}
function randomIndex(length: number) {
  return crypto.getRandomValues(new Uint32Array(1))[0] % length;
}
function shuffled(q: LadderQuestion) {
  const words = [...(q.type === "order" ? q.tokens : q.options)];
  for (let i = words.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [words[i], words[j]] = [words[j], words[i]];
  }
  return q.type === "order"
    ? { ...q, tokens: words }
    : { ...q, options: words };
}
function answerView(ticket: Ticket, replayed: boolean): LadderAnswer {
  const question = ladderQuestionSchema.parse(
    JSON.parse(ticket.question_content),
  );
  return {
    ticket_id: ticket.id,
    correct: Boolean(ticket.correct),
    answer: question.answer,
    explanation: question.explanation,
    score: ticket.score,
    base_score: ticket.base_score,
    bonus_score: ticket.bonus_score,
    streak: ticket.streak_after,
    previous_streak: ticket.streak_before,
    multiplier: ticket.multiplier_tenths / 10,
    replayed,
    repeat_question: Boolean(ticket.repeat_question),
  };
}

async function boardSnapshot(
  env: Env,
  season: Season,
  studentId: string,
  pending: string[],
  includeQuestions: boolean,
): Promise<WhiteboardLadderSnapshot> {
  // Read the score and acknowledged IDs in one snapshot. A flush can be in
  // flight when a pane is reopened, and must not count twice in the UI.
  const [rows, combo, exposure, acknowledged, member] = await env.DB.batch([
    standingsQuery(env, season.id, "demo"),
    comboQuery(env, studentId, season.id),
    env.DB.prepare(
      `SELECT question_id FROM ladder_tickets WHERE student_id=? AND season_id=?
      AND substr(question_id,1,6)='board-' AND submitted_at IS NOT NULL
      GROUP BY question_id ORDER BY MAX(rowid)`,
    ).bind(studentId, season.id),
    env.DB.prepare(
      `SELECT id FROM ladder_tickets WHERE student_id=? AND season_id=?
      AND id IN (SELECT value FROM json_each(?)) AND submitted_at IS NOT NULL`,
    ).bind(studentId, season.id, JSON.stringify(pending)),
    env.DB.prepare(
      "SELECT active FROM ladder_entries WHERE student_id=? AND season_id=?",
    ).bind(studentId, season.id),
  ]);
  const joined = Boolean(
    (member.results[0] as { active: number } | undefined)?.active,
  );
  const seen = (exposure.results as { question_id: string }[]).map(
    (row) => row.question_id,
  );
  const visited = new Set(seen);
  const board = standingsView(rows.results as Ranked[], studentId, 0, false);
  return {
    overview: {
      season: {
        id: season.id,
        starts_at: season.starts_at,
        ends_at: season.ends_at,
        bank_title: boardBank.title,
        source_status: boardBank.source_status,
        source_reference: boardBank.source_reference,
      },
      joined,
      cohort: "demo",
      daily_used: 0,
      daily_limit: null,
      pools: (Object.keys(POOLS) as Pool[]).map((pool) => {
        const questions = boardBank.questions.filter((q) => q.pool === pool);
        return {
          pool,
          total: questions.length,
          eligible: questions.filter((q) => !visited.has(q.id)).length,
        };
      }),
      ...board,
      points: 0,
      rewards: [],
      active_ticket: null,
      combo: comboView(combo.results as ComboRow[]),
    },
    questions: includeQuestions ? boardBank.questions.map(shuffled) : [],
    seen,
    committed: (acknowledged.results as { id: string }[]).map((row) => row.id),
  };
}

const boardAttemptSchema = z
  .object({
    client_request_id: z.string().uuid(),
    question_id: z.string().max(80),
    action: z.enum(["answer", "abandon", "preview"]),
    mode: z.enum(["ranked", "practice"]),
    answer: answerSchema.optional(),
    duration_ms: z
      .number()
      .int()
      .min(0)
      .max(8 * 3600000),
  })
  .strict();

async function saveBoardAttempt(
  request: Request,
  env: Env,
  season: Season,
  studentId: string,
  now: number,
) {
  const body = boardAttemptSchema.parse(await readJson(request));
  const question = boardBank.questions.find((q) => q.id === body.question_id);
  if (!question) throw new ApiError(404, "找不到这道白板题");
  if (
    body.action === "answer" &&
    (!body.answer || !validAnswer(question, body.answer))
  )
    throw new ApiError(400, "请完成所有词块或选择一个选项");
  const preview = body.action === "preview";
  const answering = body.action === "answer";
  const mode = preview ? "practice" : body.mode;
  const correct = Boolean(
    answering && body.answer && answersEqual(body.answer, question.answer),
  );
  const storedAnswer = answering
    ? Array.isArray(body.answer)
      ? JSON.stringify(body.answer)
      : body.answer!
    : null;
  const begun = Math.max(season.starts_at, now - body.duration_ms);
  // A single insert computes repeat credit and streak from previously
  // committed attempts. The outbox UUID is the idempotency key.
  const saved = await env.DB.prepare(
    `WITH input(student, season, question, play_mode, is_correct, repeat_base, first_base,
        is_preview, ticket, pool, day, content, begun, expires, finished, abandoned, answer, room) AS (
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ), history AS (
      SELECT input.*,
        EXISTS(SELECT 1 FROM ladder_tickets WHERE student_id=student AND season_id=season AND question_id=question) AS repeated,
        COALESCE((SELECT streak_after FROM ladder_tickets
          WHERE student_id=student AND season_id=season AND mode=play_mode AND submitted_at IS NOT NULL
          ORDER BY rowid DESC LIMIT 1),0) AS before
      FROM input
    ), scored AS (
      SELECT *,CASE WHEN is_correct AND play_mode='ranked' THEN CASE WHEN repeated THEN repeat_base ELSE first_base END ELSE 0 END AS base,
        CASE WHEN is_preview THEN before WHEN is_correct THEN before+1 ELSE 0 END AS after FROM history
    ), multiplied AS (
      SELECT *,CASE WHEN base>0 THEN MIN(25,10+2*(after-1)) ELSE 10 END AS multiplier FROM scored
    )
    INSERT INTO ladder_tickets(
      id,student_id,season_id,question_id,pool,mode,day,question_content,
      issued_at,expires_at,submitted_at,abandoned,answer,correct,score,
      base_score,bonus_score,streak_before,streak_after,multiplier_tenths,repeat_question,reward_base
    )
    SELECT ticket,student,season,question,pool,play_mode,day,content,begun,expires,finished,abandoned,answer,is_correct,
      CAST(ROUND(base*multiplier/10.0) AS INTEGER),base,
      CAST(ROUND(base*multiplier/10.0) AS INTEGER)-base,before,after,multiplier,repeated,
      CASE WHEN play_mode='ranked' THEN CASE WHEN repeated THEN repeat_base ELSE first_base END ELSE 0 END
    FROM multiplied
    WHERE EXISTS(SELECT 1 FROM whiteboard_panels WHERE room_id=room AND student_id=student)
      AND (is_preview OR EXISTS(SELECT 1 FROM ladder_entries
        WHERE season_id=season AND student_id=student AND active=(play_mode='ranked')))
    ON CONFLICT(id) DO NOTHING RETURNING id`,
  )
    .bind(
      studentId,
      season.id,
      question.id,
      mode,
      answering ? Number(correct) : null,
      questionBaseScore(question.pool, true),
      questionBaseScore(question.pool),
      Number(preview),
      body.client_request_id,
      question.pool,
      chinaCalendar(now).day,
      JSON.stringify(question),
      begun,
      season.ends_at,
      now,
      Number(!answering),
      storedAnswer,
      env.WHITEBOARD!.room_id,
    )
    .first();
  if (saved) return json({ ok: true });
  const replay = await env.DB.prepare(
    `SELECT 1 FROM ladder_tickets WHERE id=? AND student_id=? AND season_id=?
     AND question_id=? AND mode=? AND answer IS ? AND abandoned=?`,
  )
    .bind(
      body.client_request_id,
      studentId,
      season.id,
      question.id,
      mode,
      storedAnswer,
      Number(!answering),
    )
    .first();
  if (!replay) throw new ApiError(409, "白板练习状态已变化");
  return json({ ok: true });
}

export async function handleLadder(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "");
  const teacher = path.startsWith("/api/teacher/");
  const s = teacher
    ? await teacherAccess(request, env)
    : await session(request, env, "student");
  const boardRoute = /^\/api\/ladder\/board(?:-attempt)?$/.test(path);
  if (boardRoute && !env.WHITEBOARD)
    throw new ApiError(403, "请在多人刷题中打开此题库");
  const now = Date.now();
  if (request.method === "GET" && path === "/api/teacher/ladder/summary") {
    const existing = await env.DB.prepare(
      "SELECT id,starts_at,ends_at,bank_content,settled_at FROM ladder_seasons WHERE starts_at<=? AND id NOT LIKE 'whiteboard-%' ORDER BY starts_at DESC LIMIT 1",
    )
      .bind(now)
      .first<Season>();
    const cohort = url.searchParams.get("cohort") === "real" ? "real" : "demo";
    // This view must not create/settle seasons, expire tickets or enroll users.
    return json({
      overview: existing
        ? await overview(env, existing, null, cohort, true)
        : null,
    });
  }
  const season = await currentSeason(env, now);
  if (teacher) {
    if (request.method === "GET" && path === "/api/teacher/ladder") {
      const cohort =
        url.searchParams.get("cohort") === "real" ? "real" : "demo";
      return json({
        overview: await overview(env, season, null, cohort, true),
        current_bank: JSON.parse(season.bank_content),
        next_bank: await configuredBank(env),
      });
    }
    if (request.method === "POST" && path === "/api/teacher/ladder/bank") {
      const body = z
        .object({
          content: ladderBankSchema,
          confirmed: z.literal(true),
          preview: z.boolean().optional(),
        })
        .parse(await readJson(request));
      if (body.preview)
        return json({ ok: true, count: body.content.questions.length });
      if (
        body.content.bank_id === defaultBank.bank_id ||
        (await env.DB.prepare("SELECT id FROM ladder_banks WHERE id=?")
          .bind(body.content.bank_id)
          .first())
      )
        throw new ApiError(409, "题库版本已存在，请使用新的 bank_id");
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO ladder_banks(id,content,created_at) VALUES(?,?,?)",
        ).bind(body.content.bank_id, JSON.stringify(body.content), now),
        env.DB.prepare(
          "INSERT INTO settings(key,value) VALUES('next_ladder_bank',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ).bind(body.content.bank_id),
      ]);
      return json({ ok: true, effective: "next_season" }, 201);
    }
    throw new ApiError(404, "没有找到这个天梯管理接口");
  }
  const studentId = s.student_id!;
  const student = await env.DB.prepare(
    "SELECT is_demo FROM students WHERE id=?",
  )
    .bind(studentId)
    .first<{ is_demo: number }>();
  if (!student) throw new ApiError(401, "账号已失效");
  if (
    request.method === "POST" &&
    ["/api/ladder/next", "/api/ladder/answer", "/api/ladder/preview"].includes(
      path,
    )
  )
    await requireMemory(
      env,
      studentId,
      await activeWeek(env),
      Boolean(student.is_demo),
    );
  const cohort = student.is_demo ? "demo" : "real";
  const incremental = url.searchParams.get("incremental") === "1";
  async function issuedView(ticket: Ticket) {
    const combo = await comboState(env, studentId, ticket.season_id);
    const value = ticketView(ticket, combo[ticket.mode].current);
    if (!incremental || ticket.mode !== "ranked") return value;
    const { rank_progress } = await standings(
      env,
      ticket.season_id,
      studentId,
      cohort,
      value.potential_score,
    );
    return { ...value, rank_progress, server_now: Date.now() };
  }
  async function issueQuestion(
    pool: Pool,
    requestedMode: PlayMode | undefined,
    preview: true,
  ): Promise<LadderQuestion>;
  async function issueQuestion(
    pool: Pool,
    requestedMode?: PlayMode,
    preview?: false,
  ): Promise<Ticket>;
  async function issueQuestion(
    pool: Pool,
    requestedMode?: PlayMode,
    preview = false,
  ): Promise<Ticket | LadderQuestion> {
    const active = await activeTicket(env, studentId);
    if (active) {
      if (preview)
        throw new ApiError(409, "先完成或放下当前题，再查看例题解析");
      return active;
    }
    const bank = ladderBankSchema.parse(JSON.parse(season.bank_content));
    const candidates = bank.questions.filter((q) => q.pool === pool);
    const seen = await exposures(env, studentId, season.id);
    const member = await env.DB.prepare(
      "SELECT active FROM ladder_entries WHERE student_id=? AND season_id=?",
    )
      .bind(studentId, season.id)
      .first<{ active: number }>();
    if (!member?.active && requestedMode === "ranked" && !preview)
      throw new ApiError(403, "你已退出本周榜单，可以恢复参加或继续不计分练习");
    // Old clients may still request practice after reaching their former quota.
    // Every new attempt by a participating student now scores, regardless of that flag.
    const mode: PlayMode = member?.active ? "ranked" : "practice";
    let available = candidates.filter((q) => !seen.has(q.id));
    if (!available.length) {
      // Finish unseen questions first, then revisit the least recently seen.
      const recent = await env.DB.prepare(
        "SELECT question_id,MAX(created_at) AS last_seen FROM (SELECT question_id,issued_at AS created_at FROM ladder_tickets WHERE student_id=? AND season_id=? UNION ALL SELECT question_id,created_at FROM ladder_previews WHERE student_id=? AND season_id=?) GROUP BY question_id",
      )
        .bind(studentId, season.id, studentId, season.id)
        .all<{ question_id: string; last_seen: number }>();
      const times = new Map(
        recent.results.map((r) => [r.question_id, r.last_seen]),
      );
      const oldest = Math.min(...candidates.map((q) => times.get(q.id) || 0));
      available = candidates.filter((q) => (times.get(q.id) || 0) === oldest);
    }
    const question = shuffled(available[randomIndex(available.length)]);
    if (preview) {
      const saved = await env.DB.prepare(
        `INSERT INTO ladder_previews(season_id,student_id,question_id,created_at)
        SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM ladder_tickets WHERE student_id=? AND submitted_at IS NULL)
        ON CONFLICT(season_id,student_id,question_id) DO UPDATE SET created_at=excluded.created_at
        WHERE NOT EXISTS(SELECT 1 FROM ladder_tickets WHERE student_id=? AND submitted_at IS NULL)`,
      )
        .bind(season.id, studentId, question.id, now, studentId, studentId)
        .run();
      if (!saved.meta.changes)
        throw new ApiError(409, "已有一道练习正在进行，先完成或放下它再预览");
      return question;
    }
    const calendar = chinaCalendar(now);
    const id = crypto.randomUUID();
    const expires = Math.min(now + 15 * 60000, season.ends_at);
    const rankedCondition =
      mode === "ranked"
        ? "AND EXISTS(SELECT 1 FROM ladder_entries WHERE student_id=? AND season_id=? AND active=1)"
        : "AND NOT EXISTS(SELECT 1 FROM ladder_entries WHERE student_id=? AND season_id=? AND active=1)";
    const values: (string | number)[] = [
      id,
      studentId,
      season.id,
      question.id,
      question.pool,
      mode,
      calendar.day,
      JSON.stringify(question),
      now,
      expires,
      seen.has(question.id) ? 1 : 0,
      mode === "ranked"
        ? questionBaseScore(question.pool, seen.has(question.id))
        : 0,
      studentId,
      season.id,
      now,
    ];
    values.push(studentId, season.id);
    await env.DB.prepare(
      `INSERT OR IGNORE INTO ladder_tickets(id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at,repeat_question,reward_base)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM ladder_tickets WHERE student_id=? AND submitted_at IS NULL)
      AND EXISTS(SELECT 1 FROM ladder_seasons WHERE id=? AND settled_at IS NULL AND ends_at>?) ${rankedCondition}`,
    )
      .bind(...values)
      .run();
    const issued = await activeTicket(env, studentId);
    if (!issued) throw new ApiError(409, "当前题目状态已变化，请刷新后再试");
    return issued;
  }
  async function savedAnswer(
    ticket: Ticket,
    replayed: boolean,
    includeNext: boolean,
  ): Promise<LadderAnswer> {
    const value = answerView(ticket, replayed);
    if (!incremental || ticket.season_id !== season.id) return value;
    let next: Ticket | null = null;
    if (includeNext && Date.now() < season.ends_at) {
      try {
        // A replay may recover the already-issued question, but must not issue a new one.
        next = replayed
          ? await activeTicket(env, studentId)
          : await issueQuestion(ticket.pool);
        if (
          next &&
          (next.season_id !== season.id || next.expires_at <= Date.now())
        )
          next = null;
      } catch {
        // The answer has already been recorded. The client can request the next question separately.
      }
    }
    const combo = await comboState(env, studentId, season.id);
    const nextView = next
      ? ticketView(next, combo[next.mode].current)
      : undefined;
    const board = await standings(
      env,
      season.id,
      studentId,
      cohort,
      nextView?.potential_score,
    );
    return {
      ...value,
      next_ticket: nextView,
      standing: {
        me: board.me,
        rank_progress: board.rank_progress,
        participants: board.participants,
        combo,
      },
    };
  }
  // Every learner joins a new weekly season by default. Keep a deliberate
  // withdrawal intact; /join remains a one-click way to rejoin older clients.
  await env.DB.prepare(
    "INSERT OR IGNORE INTO ladder_entries(id,season_id,student_id,cohort,active,joined_at) VALUES(?,?,?,?,1,?)",
  )
    .bind(crypto.randomUUID(), season.id, studentId, cohort, now)
    .run();
  if (request.method === "POST" && path === "/api/ladder/board") {
    const body = z
      .object({
        pending: z.array(z.string().uuid()).max(3000),
        include_questions: z.boolean(),
      })
      .parse(await readJson(request));
    return json(
      await boardSnapshot(
        env,
        season,
        studentId,
        body.pending,
        body.include_questions,
      ),
    );
  }
  if (request.method === "POST" && path === "/api/ladder/board-attempt")
    return saveBoardAttempt(request, env, season, studentId, now);
  await expireTickets(env, studentId, now);
  if (request.method === "GET" && path === "/api/ladder")
    return json(await overview(env, season, studentId, cohort));
  if (request.method === "POST" && path === "/api/ladder/join") {
    await env.DB.prepare(
      "INSERT INTO ladder_entries(id,season_id,student_id,cohort,active,joined_at) VALUES(?,?,?,?,1,?) ON CONFLICT(season_id,student_id) DO UPDATE SET active=1",
    )
      .bind(crypto.randomUUID(), season.id, studentId, cohort, now)
      .run();
    return json(await overview(env, season, studentId, cohort));
  }
  if (request.method === "POST" && path === "/api/ladder/leave") {
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE ladder_entries SET active=0 WHERE season_id=? AND student_id=?",
      ).bind(season.id, studentId),
      env.DB.prepare(
        "UPDATE ladder_tickets SET submitted_at=?,abandoned=1 WHERE student_id=? AND submitted_at IS NULL",
      ).bind(now, studentId),
    ]);
    return json(await overview(env, season, studentId, cohort));
  }
  if (request.method === "POST" && path === "/api/ladder/abandon") {
    const body = z
      .object({ ticket_id: z.string().uuid() })
      .parse(await readJson(request));
    await env.DB.prepare(
      "UPDATE ladder_tickets SET submitted_at=?,abandoned=1 WHERE id=? AND student_id=? AND submitted_at IS NULL",
    )
      .bind(now, body.ticket_id, studentId)
      .run();
    return json(
      incremental
        ? { ok: true, combo: await comboState(env, studentId, season.id) }
        : { ok: true },
    );
  }
  if (
    request.method === "POST" &&
    (path === "/api/ladder/next" || path === "/api/ladder/preview")
  ) {
    const body = z
      .object({
        pool: poolSchema,
        mode: z.enum(["practice", "ranked"]).optional(),
      })
      .parse(await readJson(request));
    if (path.endsWith("/preview"))
      return json(await issueQuestion(body.pool, body.mode, true));
    return json(await issuedView(await issueQuestion(body.pool, body.mode)));
  }
  if (request.method === "POST" && path === "/api/ladder/answer") {
    const body = z
      .object({
        ticket_id: z.string().uuid(),
        answer: answerSchema,
        include_next: z.boolean().optional(),
      })
      .parse(await readJson(request));
    await activeTicket(env, studentId);
    const ticket = await env.DB.prepare(
      "SELECT * FROM ladder_tickets WHERE id=? AND student_id=?",
    )
      .bind(body.ticket_id, studentId)
      .first<Ticket>();
    if (!ticket) throw new ApiError(404, "没有找到这道练习题");
    const storedAnswer = Array.isArray(body.answer)
      ? JSON.stringify(body.answer)
      : body.answer;
    if (ticket.submitted_at !== null) {
      if (ticket.abandoned || ticket.answer !== storedAnswer)
        throw new ApiError(409, "这道题已结束，请获取下一题");
      return json(await savedAnswer(ticket, true, body.include_next === true));
    }
    if (ticket.season_id !== season.id || ticket.expires_at <= now)
      throw new ApiError(409, "题目已过期，请获取下一题");
    if (ticket.mode === "ranked" && now - ticket.issued_at < 1000)
      throw new ApiError(429, "先读一读题目，一秒后再提交");
    const question = ladderQuestionSchema.parse(
      JSON.parse(ticket.question_content),
    );
    if (!validAnswer(question, body.answer))
      throw new ApiError(400, "请完成所有词块或选择一个选项");
    const correct = answersEqual(body.answer, question.answer);
    // Calculate the previous streak INSIDE the same conditional UPDATE that
    // closes the ticket. Concurrent/replayed submissions cannot advance twice.
    // Rowid preserves issuance order even when requests share a millisecond.
    const beforeSql = `COALESCE((SELECT previous.streak_after FROM ladder_tickets previous
      WHERE previous.student_id=ladder_tickets.student_id
      AND previous.season_id=ladder_tickets.season_id AND previous.mode=ladder_tickets.mode
      AND previous.rowid<ladder_tickets.rowid AND previous.submitted_at IS NOT NULL
      ORDER BY previous.rowid DESC LIMIT 1),0)`;
    const streakSql = correct ? `(${beforeSql}+1)` : "0";
    const base =
      correct && ticket.mode === "ranked"
        ? (ticket.reward_base ?? POOLS[question.pool].score)
        : 0;
    const multiplierSql = base ? `MIN(25,10+2*(${streakSql}-1))` : "10";
    const scoreSql = base
      ? `CAST(ROUND(${base}*${multiplierSql}/10.0) AS INTEGER)`
      : "0";
    const updated = await env.DB.prepare(
      `UPDATE ladder_tickets SET submitted_at=?,answer=?,correct=?,score=${scoreSql},
      base_score=${base},bonus_score=(${scoreSql}-${base}),streak_before=${beforeSql},
      streak_after=${streakSql},multiplier_tenths=${multiplierSql}
      WHERE id=? AND student_id=? AND submitted_at IS NULL AND expires_at>?
      AND EXISTS(SELECT 1 FROM ladder_seasons WHERE id=? AND settled_at IS NULL AND ends_at>?)
      AND (mode='practice' OR EXISTS(SELECT 1 FROM ladder_entries WHERE student_id=? AND season_id=? AND active=1)) RETURNING *`,
    )
      .bind(
        now,
        storedAnswer,
        correct ? 1 : 0,
        ticket.id,
        studentId,
        now,
        season.id,
        now,
        studentId,
        season.id,
      )
      .first<Ticket>();
    if (updated)
      return json(
        await savedAnswer(updated, false, body.include_next === true),
      );
    const saved = await env.DB.prepare(
      "SELECT * FROM ladder_tickets WHERE id=? AND student_id=?",
    )
      .bind(ticket.id, studentId)
      .first<Ticket>();
    if (
      saved?.submitted_at &&
      !saved.abandoned &&
      saved.answer === storedAnswer
    )
      return json(await savedAnswer(saved, true, body.include_next === true));
    throw new ApiError(409, "题目状态已变化，请回到天梯刷新");
  }
  throw new ApiError(404, "没有找到这个天梯接口");
}
