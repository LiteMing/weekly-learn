import { z } from "zod";
import rawBank from "../content/vocabulary.json";
import type { Week } from "../shared/content";
import {
  buildMemoryDeck,
  buildReviewMemoryCards,
  memoryDeckSchema,
  vocabularyBankSchema,
  memorySummary,
  DEFAULT_MEMORY_REQUIRED,
  memoryRequirementSchema,
  type MemoryDeck,
  type MemoryProgress,
  type MemoryResponse,
} from "../shared/memory";
import { ApiError, json, readJson, type Env } from "./env";
import { activeWeek } from "./weeks";

const bank = vocabularyBankSchema.parse(rawBank);
const incompleteBankId = "pep-g7a-vocabulary-20261113-v1";

export async function rememberedWordCount(env: Env, studentId: string) {
  const rows = await env.DB.prepare(
    "SELECT DISTINCT card_id FROM memory_progress WHERE student_id=? AND (passed_at IS NOT NULL OR status='known')",
  )
    .bind(studentId)
    .all<{ card_id: string }>();
  const words = new Map(
    bank.cards.map((c) => [c.id, c.en.trim().toLowerCase()]),
  );
  // Repeated weeks and the same word in several units count once. Retain old card IDs.
  return new Set(
    rows.results.map((p) => words.get(p.card_id) ?? `card:${p.card_id}`),
  ).size;
}

async function deckFor(env: Env, week: Week): Promise<MemoryDeck> {
  const existing = await env.DB.prepare(
    "SELECT content FROM memory_decks WHERE week_id=?",
  )
    .bind(week.week_id)
    .first<{ content: string }>();
  if (existing) {
    const frozen = memoryDeckSchema.parse(JSON.parse(existing.content));
    if (frozen.deck_version === 2 && frozen.bank_id !== incompleteBankId)
      return frozen;
  }
  const deck = buildMemoryDeck(week, bank);
  if (existing) {
    // Upgrade ten-card samples and the known incomplete bank once, retaining progress.
    await env.DB.prepare(
      "UPDATE memory_decks SET bank_id=?,content=? WHERE week_id=? AND content=?",
    )
      .bind(deck.bank_id, JSON.stringify(deck), week.week_id, existing.content)
      .run();
  }
  await env.DB.prepare(
    "INSERT OR IGNORE INTO memory_decks(week_id,bank_id,content,created_at) VALUES(?,?,?,?)",
  )
    .bind(week.week_id, deck.bank_id, JSON.stringify(deck), Date.now())
    .run();
  // A concurrent request may have frozen its deck first; always return the stored snapshot.
  const stored = await env.DB.prepare(
    "SELECT content FROM memory_decks WHERE week_id=?",
  )
    .bind(week.week_id)
    .first<{ content: string }>();
  if (!stored) throw new ApiError(503, "记忆卡片暂时没有准备好，请重试");
  return memoryDeckSchema.parse(JSON.parse(stored.content));
}

export async function studentMemory(
  env: Env,
  studentId: string,
  week: Week,
): Promise<MemoryResponse> {
  const deck = await deckFor(env, week);
  const reviewCards = buildReviewMemoryCards(week, bank, deck.cards);
  const requirementRow = await env.DB.prepare(
    "SELECT label,card_ids FROM student_memory_requirements WHERE student_id=? AND week_id=?",
  )
    .bind(studentId, week.week_id)
    .first<{ label: string; card_ids: string }>();
  const requirement = requirementRow
    ? memoryRequirementSchema.parse({
        label: requirementRow.label,
        card_ids: JSON.parse(requirementRow.card_ids),
      })
    : undefined;
  if (requirement) {
    const ids = new Set([
      ...deck.cards.map((c) => c.id),
      ...reviewCards.map((c) => c.id),
    ]);
    if (requirement.card_ids.some((id) => !ids.has(id)))
      throw new ApiError(503, "本周必做词表需要更新，请联系老师");
  }
  const rows = await env.DB.prepare(
    "SELECT card_id,status,reviewed_at,passed_at FROM memory_progress WHERE student_id=? AND week_id=?",
  )
    .bind(studentId, week.week_id)
    .all<MemoryProgress>();
  return {
    ...deck,
    ...(reviewCards.length ? { review_cards: reviewCards } : {}),
    required_count:
      requirement?.card_ids.length ??
      week.memory_required_count ??
      DEFAULT_MEMORY_REQUIRED,
    ...(requirement ? { requirement } : {}),
    progress: rows.results,
  };
}

/** Called only after teacher authentication; applies an explicit per-week target. */
export async function setMemoryRequirements(request: Request, env: Env) {
  const body = memoryRequirementSchema
    .extend({
      week_id: z.string().min(1).max(100),
      class_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
      student_ids: z
        .array(z.string().regex(/^\d{2,6}$/))
        .min(1)
        .max(200)
        .refine((ids) => new Set(ids).size === ids.length, "学生账号不可重复"),
    })
    .strict()
    .parse(await readJson(request));
  const week = await activeWeek(env);
  if (week.week_id !== body.week_id)
    throw new ApiError(409, "本周内容已更新，请核对后再设置");
  const roster = await env.DB.prepare(
    "SELECT id FROM students WHERE class_id=?",
  )
    .bind(body.class_id)
    .all<{ id: string }>();
  const students = new Set(roster.results.map((p) => p.id));
  if (body.student_ids.some((id) => !students.has(id)))
    throw new ApiError(400, "所选账号不全属于这个班级，请核对名单");
  const deck = await deckFor(env, week);
  const reviewCards = buildReviewMemoryCards(week, bank, deck.cards);
  const available = new Set([
    ...deck.cards.map((c) => c.id),
    ...reviewCards.map((c) => c.id),
  ]);
  if (body.card_ids.some((id) => !available.has(id)))
    throw new ApiError(400, "必做词条必须来自本周或已学单元词库");
  const now = Date.now();
  const results = await env.DB.batch(
    body.student_ids.map((id) =>
      env.DB.prepare(
        "INSERT INTO student_memory_requirements(student_id,week_id,label,card_ids,updated_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM settings WHERE key='active_week' AND value=?) ON CONFLICT(student_id,week_id) DO UPDATE SET label=excluded.label,card_ids=excluded.card_ids,updated_at=excluded.updated_at",
      ).bind(
        id,
        week.week_id,
        body.label,
        JSON.stringify(body.card_ids),
        now,
        week.week_id,
      ),
    ),
  );
  if (results.some((r) => !r.meta.changes))
    throw new ApiError(409, "本周内容已更新，请核对后再设置");
  return json({
    ok: true,
    week_id: week.week_id,
    students: body.student_ids.length,
    required_count: body.card_ids.length,
  });
}

export async function requireMemory(
  env: Env,
  studentId: string,
  week: Week,
  preview: boolean,
) {
  if (preview) return;
  const summary = memorySummary(await studentMemory(env, studentId, week));
  if (!summary.unlocked)
    throw new ApiError(
      403,
      summary.total
        ? `先通过本周 ${summary.required} 张不同的记忆卡片（已通过 ${summary.passed} 张）`
        : "本周单元词表尚未准备好，请联系老师",
    );
}

export async function handleMemory(
  request: Request,
  env: Env,
  route: string,
  studentId: string,
): Promise<Response> {
  const week = await activeWeek(env);
  if (route === "GET /api/memory")
    return json(await studentMemory(env, studentId, week));
  if (route === "POST /api/memory/review") {
    const body = z
      .object({
        week_id: z.string(),
        card_id: z.string().max(80),
        meaning: z.string().trim().min(1).max(180),
        client_request_id: z.string().uuid().optional(),
      })
      .strict()
      .parse(await readJson(request));
    if (body.week_id !== week.week_id)
      throw new ApiError(409, "本周卡片已更新，请刷新后继续");
    const deck = await deckFor(env, week);
    const reviewCards = buildReviewMemoryCards(week, bank, deck.cards);
    const card =
      deck.cards.find((c) => c.id === body.card_id) ??
      reviewCards.find((c) => c.id === body.card_id);
    if (!card) throw new ApiError(404, "这张卡片不在本周词库中");
    const status = body.meaning === card.zh ? "known" : "again";
    const id = body.client_request_id;
    const writer = id ? crypto.randomUUID() : "";
    const now = Date.now();
    const write = env.DB.prepare(
      `INSERT INTO memory_progress(student_id,week_id,card_id,status,reviewed_at,passed_at)
       SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM settings WHERE key='active_week' AND value=?)
       ${id ? "AND EXISTS(SELECT 1 FROM memory_review_receipts WHERE student_id=? AND request_id=? AND writer=?)" : ""}
       ON CONFLICT(student_id,week_id,card_id) DO UPDATE SET status=excluded.status,reviewed_at=excluded.reviewed_at,
         passed_at=COALESCE(memory_progress.passed_at,excluded.passed_at)
       RETURNING card_id,status,reviewed_at,passed_at`,
    ).bind(
      studentId,
      week.week_id,
      card.id,
      status,
      now,
      status === "known" ? now : null,
      week.week_id,
      ...(id ? [studentId, id, writer] : []),
    );
    let saved: MemoryProgress | undefined | null;
    if (id) {
      const [, progress, receipt] = await env.DB.batch<
        | MemoryProgress
        | {
            week_id: string;
            card_id: string;
            meaning: string;
          }
      >([
        env.DB.prepare(
          `INSERT OR IGNORE INTO memory_review_receipts
          SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM settings WHERE key='active_week' AND value=?)`,
        ).bind(
          studentId,
          id,
          week.week_id,
          card.id,
          body.meaning,
          writer,
          week.week_id,
        ),
        write,
        env.DB.prepare(
          "SELECT week_id,card_id,meaning FROM memory_review_receipts WHERE student_id=? AND request_id=?",
        ).bind(studentId, id),
      ]);
      const old = receipt.results[0];
      if (
        old &&
        "meaning" in old &&
        (old.week_id !== week.week_id ||
          old.card_id !== card.id ||
          old.meaning !== body.meaning)
      )
        throw new ApiError(409, "这次复习已用于另一张卡片");
      const changed = progress.results[0];
      saved =
        changed && "status" in changed
          ? changed
          : old
            ? await env.DB.prepare(
                "SELECT card_id,status,reviewed_at,passed_at FROM memory_progress WHERE student_id=? AND week_id=? AND card_id=?",
              )
                .bind(studentId, week.week_id, card.id)
                .first<MemoryProgress>()
            : null;
    } else saved = await write.first<MemoryProgress>();
    if (!saved) throw new ApiError(409, "本周卡片已更新，请刷新后继续");
    if (new URL(request.url).searchParams.get("incremental") === "1")
      return json(saved);
    return json(await studentMemory(env, studentId, week));
  }
  throw new ApiError(404, "没有找到这个接口");
}
