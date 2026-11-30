import { z } from "zod";
import rawVocabulary from "../content/vocabulary.json";
import {
  isCorrect,
  publicQuestion,
  type Question,
  type Week,
} from "../shared/content";
import { answerSchema, validAnswer } from "../shared/answers";
import {
  difficultyReasonSchema,
  type DifficultyReason,
  type PracticeSupport,
  type PracticeSupportResponse,
  type SupportPhase,
  type SupportReport,
} from "../shared/practice-support";
import { ApiError, json, readJson, type Env } from "./env";
import {
  similarQuestionJobStatement,
  wakeSimilarQuestionWorker,
} from "./similar-practice";
import type { StudentRow } from "./report";
import {
  sealAnswer,
  sealSalt,
  type AnswerSeal,
  type SupportSealPayload,
} from "../shared/answer-seal";

type Row = {
  id: string;
  student_id: string;
  week_id: string;
  question_id: string;
  reason: DifficultyReason | null;
  phase: SupportPhase;
  word_index: number;
  flipped: number;
  bridge_index: number;
  retry_after_count: number;
  revision: number;
  created_at: number;
  updated_at: number;
};
type Initial = {
  question_id: string;
  correct: number;
  answer: string;
  created_at: number;
};
const questions = (week: Week) => [...week.stage1_base, ...week.stage2_grammar];
const stageQuestions = (week: Week, id: string) =>
  week.stage1_base.some((q) => q.id === id)
    ? week.stage1_base
    : week.stage2_grammar;
const requestSchema = z
  .object({
    request_id: z.string().uuid(),
    action: z.enum(["reason", "flip", "remember", "bridge", "retry"]),
    reason: difficultyReasonSchema.optional(),
    answer: answerSchema.optional(),
    card_id: z.string().max(80).optional(),
    duration_ms: z.number().int().min(0).max(86400000).optional(),
  })
  .strict();
async function initialAnswers(env: Env, studentId: string, week: Week) {
  return (
    await env.DB.prepare(
      "SELECT question_id,correct,answer,created_at FROM attempts WHERE student_id=? AND week_id=? AND attempt_no=1",
    )
      .bind(studentId, week.week_id)
      .all<Initial>()
  ).results;
}
function profile(week: Week, id: string) {
  const q = questions(week).find((q) => q.id === id);
  if (!q?.support) throw new ApiError(409, "这道题的补练内容尚未准备好");
  const cards = q.support.word_ids.map((id) =>
    rawVocabulary.cards.find((c) => c.id === id),
  );
  if (cards.some((c) => !c)) throw new ApiError(409, "补练词条尚未准备好");
  return { q, plan: q.support, cards: cards.filter((c) => c !== undefined) };
}
function ready(row: Row, week: Week, initial: Initial[]) {
  const ids = new Set(stageQuestions(week, row.question_id).map((q) => q.id));
  const answered = initial.filter((a) => ids.has(a.question_id)).length;
  return (
    row.phase === "queued" &&
    (answered >= row.retry_after_count || answered >= ids.size)
  );
}
function view(row: Row, week: Week, initial: Initial[]): PracticeSupport {
  const { q, plan, cards } = profile(week, row.question_id);
  const card = cards[row.word_index];
  const check = plan.checks[row.bridge_index];
  return {
    id: row.id,
    question_id: row.question_id,
    phase: row.phase,
    reason: row.reason,
    ready: ready(row, week, initial),
    word_index: row.word_index,
    word_total: cards.length,
    bridge_index: row.bridge_index,
    bridge_total: plan.checks.length,
    retry_after_count: row.retry_after_count,
    question: publicQuestion(q),
    ...(row.phase === "cards" && card
      ? {
          card: {
            id: card.id,
            en: card.en,
            flipped: Boolean(row.flipped),
            ...(row.flipped ? { zh: card.zh } : {}),
          },
        }
      : {}),
    ...(row.phase === "bridge" && check
      ? {
          reading_hint: plan.reading_hint,
          check: { prompt: check.prompt, options: check.options },
        }
      : {}),
    ...(row.phase === "queued"
      ? {
          retry_hint:
            row.reason === "attention"
              ? q.scaffold_hint
              : "先自己读一遍，再试试看。",
        }
      : {}),
  };
}
export function supportSeals(
  week: Week,
  studentId = "",
): Record<string, AnswerSeal> {
  if (!week.learning_support) return {};
  const seals: Record<string, AnswerSeal> = {};
  for (const item of questions(week)) {
    const { q, plan, cards } = profile(week, item.id);
    seals[q.id] = sealAnswer<SupportSealPayload>(
      week.week_id,
      q.id,
      q.answer,
      {
        a: q.answer,
        e: q.explanation,
        h: q.scaffold_hint,
        r: plan.reading_hint,
        w: cards.map((c) => ({ i: c.id, e: c.en, z: c.zh })),
        k: plan.checks.map((c) => ({
          p: c.prompt,
          o: c.options,
          a: c.answer,
          e: c.explanation,
        })),
      },
      studentId ? sealSalt(studentId, week.week_id, q.id) : undefined,
    );
  }
  return seals;
}
export async function openSupportEventIds(
  env: Env,
  studentId: string,
  week: Week,
): Promise<string[]> {
  if (!week.learning_support) return [];
  const rows = await env.DB.prepare(
    "SELECT e.request_id FROM practice_support_events e JOIN practice_support s ON s.id=e.support_id WHERE e.student_id=? AND s.week_id=? AND s.phase<>'resolved'",
  )
    .bind(studentId, week.week_id)
    .all<{ request_id: string }>();
  return rows.results.map((r) => r.request_id);
}
export async function studentSupport(
  env: Env,
  studentId: string,
  week: Week,
  pendingOnly = false,
) {
  if (!week.learning_support) return [];
  const [rows, initial] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM practice_support WHERE student_id=? AND week_id=? ${pendingOnly ? "AND phase<>'resolved'" : ""} ORDER BY created_at,id`,
    )
      .bind(studentId, week.week_id)
      .all<Row>(),
    initialAnswers(env, studentId, week),
  ]);
  return rows.results.map((row) => view(row, week, initial));
}
export async function submitSupportedAnswer(
  env: Env,
  studentId: string,
  week: Week,
  q: Question,
  answer: string | string[],
  duration: number,
  preview: boolean,
  incremental = false,
  supportId?: string,
  clientRequestId?: string,
  context?: { waitUntil(task: Promise<unknown>): void },
) {
  profile(week, q.id);
  const initial = await initialAnswers(env, studentId, week);
  const previous = initial.find((a) => a.question_id === q.id);
  if (previous) {
    if (previous.answer !== JSON.stringify(answer))
      throw new ApiError(409, "先完成错因反馈与补练，再回来重做");
    return json({
      correct: Boolean(previous.correct),
      finished: Boolean(previous.correct),
      attempt_no: 1,
      retry_after: 0,
      ...(incremental
        ? { support: await studentSupport(env, studentId, week, true) }
        : {}),
      ...(previous.correct
        ? { explanation: q.explanation, correct_answer: q.answer }
        : {}),
    });
  }
  if (!preview && week.stage2_grammar.some((item) => item.id === q.id)) {
    const done = await env.DB.prepare(
      "SELECT question_id FROM attempts WHERE student_id=? AND week_id=? AND correct=1",
    )
      .bind(studentId, week.week_id)
      .all<{ question_id: string }>();
    if (
      !week.stage1_base.every((q) =>
        done.results.some((a) => a.question_id === q.id),
      )
    )
      throw new ApiError(403, "先完成第一阶练习和错题补练");
  }
  const correct = isCorrect(q, answer),
    now = Date.now();
  const id = supportId ?? crypto.randomUUID();
  const ids = new Set(stageQuestions(week, q.id).map((q) => q.id));
  const after = initial.filter((a) => ids.has(a.question_id)).length + 3;
  const inserted = env.DB.prepare(
    `INSERT OR IGNORE INTO attempts(student_id,week_id,question_id,attempt_no,answer,correct,duration_ms,rapid,created_at,retry_after,client_request_id)
    SELECT ?,?,?,1,?,?,?,?,?,0,? WHERE NOT EXISTS(SELECT 1 FROM practice_support WHERE student_id=? AND week_id=? AND phase IN ('reason','cards','bridge'))`,
  ).bind(
    studentId,
    week.week_id,
    q.id,
    JSON.stringify(answer),
    Number(correct),
    duration,
    Number(!correct && duration < 2500),
    now,
    clientRequestId ?? null,
    studentId,
    week.week_id,
  );
  const statements = [inserted];
  if (!correct)
    statements.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO practice_support(id,student_id,week_id,question_id,phase,retry_after_count,created_at,updated_at)
    SELECT ?,?,?,?,'reason',?,?,? WHERE EXISTS(SELECT 1 FROM attempts WHERE student_id=? AND week_id=? AND question_id=? AND attempt_no=1 AND correct=0)`,
      ).bind(
        id,
        studentId,
        week.week_id,
        q.id,
        after,
        now,
        now,
        studentId,
        week.week_id,
        q.id,
      ),
    );
  if (!correct) statements.push(similarQuestionJobStatement(env, week, q, now));
  const result = await env.DB.batch(statements);
  if (!result[0].meta.changes)
    throw new ApiError(409, "先完成眼前的错因反馈与补练");
  if (!correct) wakeSimilarQuestionWorker(env, context);
  return json({
    correct,
    finished: correct,
    attempt_no: 1,
    retry_after: 0,
    ...(incremental
      ? { support: await studentSupport(env, studentId, week, true) }
      : {}),
    ...(correct
      ? { explanation: q.explanation, correct_answer: q.answer }
      : {}),
  });
}
export async function handleSupport(
  request: Request,
  env: Env,
  week: Week,
  studentId: string,
) {
  if (!week.learning_support) throw new ApiError(404, "本周未启用错题补练");
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === "/api/practice-support")
    return json({ tasks: await studentSupport(env, studentId, week) });
  const match = /^\/api\/practice-support\/([\da-f-]{36})$/.exec(path);
  if (!match || request.method !== "POST")
    throw new ApiError(404, "没有找到这次补练");
  const body = requestSchema.parse(await readJson(request));
  const encoded = JSON.stringify({
    action: body.action,
    reason: body.reason,
    answer: body.answer,
    card_id: body.card_id,
    duration_ms: body.duration_ms,
  });
  const previous = await env.DB.prepare(
    "SELECT support_id,answer,response FROM practice_support_events WHERE student_id=? AND request_id=?",
  )
    .bind(studentId, body.request_id)
    .first<{ support_id: string; answer: string; response: string }>();
  if (previous) {
    if (previous.support_id !== match[1] || previous.answer !== encoded)
      throw new ApiError(409, "这次请求已用于另一项操作");
    return json({ ...JSON.parse(previous.response), replayed: true });
  }
  const row = await env.DB.prepare(
    "SELECT * FROM practice_support WHERE id=? AND student_id=? AND week_id=?",
  )
    .bind(match[1], studentId, week.week_id)
    .first<Row>();
  if (!row) throw new ApiError(404, "没有找到这次补练");
  const { q, plan, cards } = profile(week, row.question_id);
  const initial = await initialAnswers(env, studentId, week);
  const next = { ...row },
    now = Date.now();
  let correct: boolean | undefined, explanation: string | undefined;
  if (body.action === "reason") {
    if (row.phase !== "reason" || !body.reason)
      throw new ApiError(409, "请先选择这次没做对的主要原因");
    next.reason = body.reason;
    next.phase =
      body.reason === "vocabulary"
        ? "cards"
        : body.reason === "sentence"
          ? "bridge"
          : "queued";
    next.word_index = 0;
    next.flipped = 0;
  } else if (body.action === "flip" || body.action === "remember") {
    if (row.phase !== "cards" || body.card_id !== cards[row.word_index]?.id)
      throw new ApiError(409, "请先看当前这张记忆卡片");
    if (body.action === "flip") next.flipped = 1;
    else {
      if (!row.flipped) throw new ApiError(409, "先翻面核对词义");
      next.word_index++;
      next.flipped = 0;
      if (next.word_index >= cards.length) next.phase = "queued";
    }
  } else if (body.action === "bridge") {
    const check = plan.checks[row.bridge_index];
    if (
      row.phase !== "bridge" ||
      !check ||
      typeof body.answer !== "string" ||
      !check.options.includes(body.answer)
    )
      throw new ApiError(409, "请完成当前这句补练");
    correct = body.answer === check.answer;
    if (correct) {
      explanation = check.explanation;
      next.bridge_index++;
      if (next.bridge_index >= plan.checks.length) next.phase = "queued";
    } else next.phase = "reason";
  } else {
    if (!ready(row, week, initial))
      throw new ApiError(409, "先完成补练和中间的练习，再回来重做");
    const other = await env.DB.prepare(
      "SELECT id FROM practice_support WHERE student_id=? AND week_id=? AND id<>? AND phase IN ('reason','cards','bridge') LIMIT 1",
    )
      .bind(studentId, week.week_id, row.id)
      .first();
    if (other) throw new ApiError(409, "先完成眼前的错因反馈与补练");
    if (
      body.answer === undefined ||
      !validAnswer(q, body.answer) ||
      body.duration_ms === undefined
    )
      throw new ApiError(400, "请完成题目再提交");
    correct = isCorrect(q, body.answer);
    next.phase = correct ? "resolved" : "reason";
    if (!correct) {
      next.word_index = 0;
      next.flipped = 0;
      next.bridge_index = 0;
      const ids = new Set(stageQuestions(week, q.id).map((q) => q.id));
      next.retry_after_count =
        initial.filter((a) => ids.has(a.question_id)).length + 2;
    } else explanation = q.explanation;
  }
  next.revision++;
  next.updated_at = now;
  const response: PracticeSupportResponse = {
    task: view(next, week, initial),
    ...(correct !== undefined ? { correct } : {}),
    ...(explanation ? { explanation } : {}),
  };
  const statements = [
    env.DB.prepare(
      "UPDATE practice_support SET reason=?,phase=?,word_index=?,flipped=?,bridge_index=?,retry_after_count=?,revision=?,last_request_id=?,updated_at=? WHERE id=? AND student_id=? AND revision=? AND NOT EXISTS(SELECT 1 FROM practice_support_events WHERE student_id=? AND request_id=?)",
    ).bind(
      next.reason,
      next.phase,
      next.word_index,
      next.flipped,
      next.bridge_index,
      next.retry_after_count,
      next.revision,
      body.request_id,
      now,
      row.id,
      studentId,
      row.revision,
      studentId,
      body.request_id,
    ),
    env.DB.prepare(
      `INSERT OR IGNORE INTO practice_support_events(support_id,student_id,request_id,action,answer,correct,duration_ms,response,created_at)
      SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM practice_support WHERE id=? AND last_request_id=?)`,
    ).bind(
      row.id,
      studentId,
      body.request_id,
      body.action,
      encoded,
      correct === undefined ? null : Number(correct),
      body.duration_ms ?? null,
      JSON.stringify(response),
      now,
      row.id,
      body.request_id,
    ),
  ];
  if (body.action === "retry" && correct)
    statements.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO attempts(student_id,week_id,question_id,attempt_no,answer,correct,duration_ms,rapid,created_at,retry_after)
    SELECT ?,?,?,2,?,1,?,0,?,0 WHERE EXISTS(SELECT 1 FROM practice_support_events WHERE student_id=? AND request_id=? AND correct=1)`,
      ).bind(
        studentId,
        week.week_id,
        q.id,
        JSON.stringify(body.answer),
        body.duration_ms!,
        now,
        studentId,
        body.request_id,
      ),
    );
  const result = await env.DB.batch(statements);
  if (!result[0].meta.changes) {
    const replay = await env.DB.prepare(
      "SELECT support_id,answer,response FROM practice_support_events WHERE student_id=? AND request_id=?",
    )
      .bind(studentId, body.request_id)
      .first<{ support_id: string; answer: string; response: string }>();
    if (replay?.support_id === row.id && replay.answer === encoded)
      return json({ ...JSON.parse(replay.response), replayed: true });
    throw new ApiError(409, "补练进度已更新，请刷新后继续");
  }
  return json(response);
}
export async function supportReport(
  env: Env,
  week: Week,
  roster: StudentRow[],
  cohort: "real" | "demo",
): Promise<SupportReport> {
  const students = roster.filter(
    (s) => Boolean(s.is_demo) === (cohort === "demo"),
  );
  const allowed = new Set(students.map((s) => s.id));
  const rows = (
    await env.DB.prepare(
      "SELECT * FROM practice_support WHERE week_id=? ORDER BY created_at",
    )
      .bind(week.week_id)
      .all<Row>()
  ).results.filter((r) => allowed.has(r.student_id));
  const events = (
    await env.DB.prepare(
      "SELECT e.* FROM practice_support_events e JOIN practice_support s ON s.id=e.support_id WHERE s.week_id=?",
    )
      .bind(week.week_id)
      .all<{ student_id: string; action: string; answer: string }>()
  ).results.filter((r) => allowed.has(r.student_id));
  const reasons = () => ({ vocabulary: 0, sentence: 0, attention: 0 });
  const summary = students
    .filter((s) => rows.some((r) => r.student_id === s.id))
    .map((s) => {
      const own = rows.filter((r) => r.student_id === s.id),
        log = events.filter((e) => e.student_id === s.id),
        reported = reasons();
      for (const event of log.filter((e) => e.action === "reason")) {
        const reason = JSON.parse(event.answer).reason as DifficultyReason;
        reported[reason]++;
      }
      return {
        id: s.id,
        alias: s.alias,
        reasons: reported,
        pending: own.filter((r) => r.phase !== "resolved").length,
        resolved: own.filter((r) => r.phase === "resolved").length,
        word_reviews: log.filter((e) => e.action === "remember").length,
        extra_answers: log.filter((e) => e.action === "bridge").length,
        retry_answers: log.filter((e) => e.action === "retry").length,
        items: own.map((r) => ({
          question_id: r.question_id,
          tag:
            questions(week).find((q) => q.id === r.question_id)?.tag ||
            r.question_id,
          reason: r.reason,
          phase: r.phase,
        })),
      };
    });
  const total = reasons();
  for (const s of summary)
    for (const reason of Object.keys(total) as DifficultyReason[])
      total[reason] += s.reasons[reason];
  return {
    tasks: rows.length,
    resolved: rows.filter((r) => r.phase === "resolved").length,
    pending: rows.filter((r) => r.phase !== "resolved").length,
    reasons: total,
    word_reviews: summary.reduce((n, s) => n + s.word_reviews, 0),
    extra_answers: summary.reduce((n, s) => n + s.extra_answers, 0),
    retry_answers: summary.reduce((n, s) => n + s.retry_answers, 0),
    students: summary,
  };
}
