import { afterEach, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import rawBank from "../../content/vocabulary.json";
import rawWeek from "../../content/demo-week.json";
import { weekSchema } from "../../shared/content";
import {
  buildMemoryDeck,
  completedUnits,
  currentMemoryUnits,
  memorySummary,
  pendingMemoryCards,
  vocabularyBankSchema,
  type MemoryResponse,
} from "../../shared/memory";
import { SqliteDatabase } from "../../server/sqlite";
import {
  migrate,
  seedProduction,
  importAccounts,
} from "../../server/production";
import { newSession } from "../../server/auth";
import { handleApi } from "../../server/api";

const bank = vocabularyBankSchema.parse(rawBank);
const week = weekSchema.parse(rawWeek);
const databases: SqliteDatabase[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  vi.restoreAllMocks();
});

async function fixture() {
  const db = new SqliteDatabase(":memory:");
  databases.push(db);
  migrate(db, resolve("migrations"));
  seedProduction(db, resolve("content"));
  importAccounts(
    db,
    ["991801", "991802"].map((id) => ({
      id,
      alias: "卡片测试",
      salt: "a".repeat(32),
      pin_hash: "b".repeat(64),
    })),
  );
  const env = { DB: db.asD1(), APP_ENV: "production" };
  const origin = "http://127.0.0.1:18089";
  const cookie = async (id: string) =>
    (
      await newSession(
        new Request(origin),
        env,
        id === "teacher" ? "teacher" : "student",
        id === "teacher" ? null : id,
      )
    ).split(";")[0];
  const a = await cookie("991801"),
    b = await cookie("991802"),
    teacher = await cookie("teacher");
  async function call(path: string, body?: unknown, token = a) {
    return handleApi(
      new Request(origin + "/api" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { cookie: token, origin, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  }
  async function get(token = a): Promise<MemoryResponse> {
    const response = await call("/memory", undefined, token);
    expect(response.status).toBe(200);
    return response.json();
  }
  return { db, call, get, a, b, teacher, cookie };
}

describe("textbook vocabulary and weekly memory decks", () => {
  it("requires every named card only for assigned students and credits prior passes without clearing progress", async () => {
    const { db, get, call, teacher, b } = await fixture();
    db.native.exec(
      "INSERT INTO classes(id,name) VALUES('sample-b','8班'); UPDATE students SET class_id='sample-b'",
    );
    const deck = await get();
    const required = deck.cards.slice(0, 25).map((c) => c.id);
    const mark = (id: string, status = "known") =>
      call("/memory/review", {
        week_id: deck.week_id,
        card_id: id,
        meaning:
          status === "known"
            ? deck.cards.find((c) => c.id === id)!.zh
            : "错误释义",
      });
    await mark(required[0]);
    for (const c of deck.cards.slice(25, 35)) await mark(c.id);
    expect(memorySummary(await get()).unlocked).toBe(true);
    const before = db.native.prepare("SELECT * FROM memory_progress").all();
    const task = {
      week_id: deck.week_id,
      class_id: "sample-b",
      student_ids: ["991801"],
      label: "课本 p.36—39 词汇",
      card_ids: required,
    };
    for (let i = 0; i < 2; i++)
      expect(
        (await call("/teacher/memory-requirements", task, teacher)).status,
      ).toBe(200);
    expect(db.native.prepare("SELECT * FROM memory_progress").all()).toEqual(
      before,
    );
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM student_memory_requirements")
        .get()?.n,
    ).toBe(1);
    const assigned = await get();
    expect(assigned.cards).toEqual(deck.cards);
    expect(assigned.requirement).toEqual({
      label: task.label,
      card_ids: required,
    });
    expect(memorySummary(assigned)).toMatchObject({
      passed: 1,
      known: 11,
      required: 25,
      unlocked: false,
    });
    expect((await get(b)).requirement).toBeUndefined();
    expect((await get(b)).required_count).toBe(10);
    const answer = {
      week_id: week.week_id,
      question_id: week.stage1_base[0].id,
      answer: week.stage1_base[0].answer,
      duration_ms: 5000,
    };
    expect((await call("/answer", answer)).status).toBe(403);
    expect(
      (await call("/ladder/next", { mode: "practice", pool: "core" })).status,
    ).toBe(403);
    await mark(required[1], "again");
    expect(pendingMemoryCards(await get())[0].id).toBe(required[2]);
    for (const id of required.slice(1, -1)) await mark(id);
    expect(memorySummary(await get())).toMatchObject({
      passed: 24,
      unlocked: false,
    });
    expect((await call("/answer", answer)).status).toBe(403);
    await mark(required.at(-1)!);
    await mark(required.at(-1)!);
    await mark(required[0], "again");
    expect(memorySummary(await get())).toMatchObject({
      passed: 25,
      required: 25,
      unlocked: true,
    });
    expect((await call("/answer", answer)).status).toBe(200);
    const next = { ...week, week_id: "assigned-next-week" };
    db.native
      .prepare("INSERT INTO weeks VALUES(?,?,?)")
      .run(next.week_id, JSON.stringify(next), Date.now());
    db.native
      .prepare("UPDATE settings SET value=? WHERE key='active_week'")
      .run(next.week_id);
    expect((await get()).requirement).toBeUndefined();
    expect(memorySummary(await get())).toMatchObject({
      passed: 0,
      required: 10,
    });
  });

  it("authenticates assignment imports and rejects cross-class, stale, duplicate or unknown targets atomically", async () => {
    const { db, call, teacher, get } = await fixture();
    db.native.exec(
      "INSERT INTO classes(id,name) VALUES('sample-a','7班'),('sample-b','8班'); UPDATE students SET class_id=CASE id WHEN '991801' THEN 'sample-b' ELSE 'sample-a' END",
    );
    const deck = await get();
    const task = {
      week_id: deck.week_id,
      class_id: "sample-b",
      student_ids: ["991801"],
      label: "指定词汇",
      card_ids: [deck.cards[0].id],
    };
    const path = "/teacher/memory-requirements";
    expect((await call(path, task, "")).status).toBe(401);
    expect((await call(path, task)).status).toBe(403);
    for (const [change, status] of [
      [{ student_ids: ["991801", "991802"] }, 400],
      [{ student_ids: ["991801", "991801"] }, 400],
      [{ week_id: "old-week" }, 409],
      [{ card_ids: [deck.cards[0].id, "u7-celebrate"] }, 400],
      [{ card_ids: [deck.cards[0].id, deck.cards[0].id] }, 400],
      [{ card_ids: [] }, 400],
    ] as const)
      expect((await call(path, { ...task, ...change }, teacher)).status).toBe(
        status,
      );
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM student_memory_requirements")
        .get()?.n,
    ).toBe(0);
    expect((await call(path, task, teacher)).status).toBe(200);
    db.native.prepare("DELETE FROM students WHERE id=?").run("991801");
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM student_memory_requirements")
        .get()?.n,
    ).toBe(0);
  });

  it("cannot satisfy a named target using unrelated passes or missing cards", () => {
    const deck = buildMemoryDeck(week, bank);
    const data: MemoryResponse = {
      ...deck,
      requirement: {
        label: "指定两词",
        card_ids: [deck.cards[0].id, "missing-card"],
      },
      progress: deck.cards.map((c) => ({
        card_id: c.id,
        status: "known",
        reviewed_at: 1,
      })),
    };
    expect(memorySummary(data)).toMatchObject({
      known: 44,
      passed: 1,
      required: 2,
      unlocked: false,
    });
  });

  it("includes the complete current-unit wordlist, including proper names, without sampling", () => {
    expect(bank.cards).toHaveLength(329);
    expect(new Set(bank.cards.map((c) => c.unit)).size).toBe(10);
    expect(
      bank.cards.every((c) => c.source_page >= 106 && c.source_page <= 112),
    ).toBe(true);
    expect(completedUnits(week)).toEqual(["SU1", "SU2", "SU3", "U1", "U2"]);
    const deck = buildMemoryDeck(week, bank);
    expect(currentMemoryUnits(week)).toEqual(["U3"]);
    expect(deck.cards).toHaveLength(44);
    expect(deck.cards).toEqual(bank.cards.filter((c) => c.unit === "U3"));
    expect(deck.cards.at(-1)?.en).toBe("Flora");
    expect(deck.cards.every((c) => deck.units.includes(c.unit))).toBe(true);
    expect(
      deck.cards.filter((c) => c.kind === "phrase").length,
    ).toBeGreaterThanOrEqual(3);
    expect(buildMemoryDeck(week, bank)).toEqual(deck);
    expect(
      buildMemoryDeck({ ...week, week_id: "next-week" }, bank).cards,
    ).toEqual(deck.cards);
    expect(
      buildMemoryDeck({ ...week, unit_title: "Starter Unit 1 · Hello!" }, bank)
        .cards,
    ).toHaveLength(21);
    expect(
      buildMemoryDeck({ ...week, unit_title: "Unmapped custom week" }, bank)
        .cards,
    ).toHaveLength(0);
    const small = buildMemoryDeck({ ...week, memory_unit: "SU2" }, bank);
    expect(small.cards).toHaveLength(5);
    const duplicated = {
      ...bank,
      cards: [
        ...bank.cards,
        { ...bank.cards[0], id: "other-unit-same-word", unit: "U1" as const },
      ],
    };
    const unique = buildMemoryDeck(week, duplicated);
    expect(new Set(unique.cards.map((c) => c.en.toLowerCase())).size).toBe(
      unique.cards.length,
    );
  });

  it("rotates forgotten words behind unseen cards and counts only known cards in this deck", () => {
    const deck = buildMemoryDeck(week, bank);
    const data: MemoryResponse = {
      ...deck,
      progress: [
        { card_id: deck.cards[0].id, status: "again", reviewed_at: 100 },
        { card_id: deck.cards[1].id, status: "known", reviewed_at: 101 },
        { card_id: "not-in-deck", status: "known", reviewed_at: 102 },
      ],
    };
    expect(memorySummary(data)).toEqual({
      known: 1,
      total: 44,
      passed: 1,
      required: 10,
      unlocked: false,
    });
    expect(pendingMemoryCards(data)).toHaveLength(43);
    expect(pendingMemoryCards(data).at(-1)?.id).toBe(deck.cards[0].id);
  });

  it("freezes one shared deck, persists per student and preserves exercise and scoring state", async () => {
    const { db, get, call, b, cookie } = await fixture();
    const [first, concurrent] = await Promise.all([get(), get()]);
    expect(first.cards).toEqual(concurrent.cards);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM memory_decks").get()?.n,
    ).toBe(1);
    const question = week.stage1_base[0];
    expect(
      (
        await call("/answer", {
          week_id: week.week_id,
          question_id: question.id,
          answer: question.answer,
          duration_ms: 5000,
        })
      ).status,
    ).toBe(403);
    const attempts = db.native.prepare("SELECT * FROM attempts").all();
    const pathBefore = (await (
      await call("/learning-path")
    ).json()) as import("../../shared/learning-path").LearningPath;
    const now = Date.now();
    const time = vi.spyOn(Date, "now").mockReturnValue(now);
    const review = (status: "again" | "known") =>
      call("/memory/review", {
        week_id: first.week_id,
        card_id: first.cards[0].id,
        meaning: status === "known" ? first.cards[0].zh : "错误释义",
      });
    expect((await review("again")).status).toBe(200);
    time.mockReturnValue(now + 1000);
    await review("again");
    expect((await get()).progress[0].reviewed_at).toBe(now + 1000);
    await Promise.all([review("known"), review("known")]);
    expect(memorySummary(await get())).toMatchObject({
      known: 1,
      total: 44,
      passed: 1,
    });
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM memory_progress").get()?.n,
    ).toBe(1);
    expect(memorySummary(await get(await cookie("991801")))).toMatchObject({
      known: 1,
      total: 44,
    });
    expect((await get(b)).progress).toEqual([]);
    expect(db.native.prepare("SELECT * FROM attempts").all()).toEqual(attempts);
    const pathAfter = (await (
      await call("/learning-path")
    ).json()) as import("../../shared/learning-path").LearningPath;
    expect({ ...pathAfter, memory: undefined }).toEqual({
      ...pathBefore,
      memory: undefined,
    });
    expect(pathAfter.memory.passed).toBe(1);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM ladder_tickets").get()?.n,
    ).toBe(0);
    expect(await (await call("/week")).json()).toMatchObject({
      memory: { known: 1, total: 44 },
    });
    // A source update cannot replace a previously frozen weekly snapshot.
    const frozen = {
      ...first,
      bank_id: "prior-bank",
      cards: first.cards.map((c, i) =>
        i === 0 ? { ...c, zh: "原周词库快照" } : c,
      ),
    };
    db.native
      .prepare("UPDATE memory_decks SET content=? WHERE week_id=?")
      .run(JSON.stringify(frozen), week.week_id);
    expect((await get()).cards[0].zh).toBe("原周词库快照");
  });

  it("rejects wrong roles, forged cards, cross-student fields and stale weeks without clearing past progress", async () => {
    const { db, call, get, teacher } = await fixture();
    expect((await call("/memory", undefined, "")).status).toBe(401);
    expect((await call("/memory", undefined, teacher)).status).toBe(403);
    const deck = await get();
    const body = {
      week_id: deck.week_id,
      card_id: deck.cards[0].id,
      meaning: deck.cards[0].zh,
    };
    expect(
      (await call("/memory/review", { ...body, student_id: "991802" })).status,
    ).toBe(400);
    expect(
      (await call("/memory/review", { ...body, card_id: "u7-celebrate" }))
        .status,
    ).toBe(404);
    expect(
      (await call("/memory/review", { ...body, status: "guess" })).status,
    ).toBe(400);
    expect((await call("/memory/review", body, teacher)).status).toBe(403);
    expect((await call("/memory/review", body)).status).toBe(200);
    const next = {
      ...week,
      week_id: "memory-next-week",
      unit_title: "Unit 4 · My Favourite Subject",
    };
    db.native
      .prepare("INSERT INTO weeks VALUES(?,?,?)")
      .run(next.week_id, JSON.stringify(next), Date.now());
    db.native
      .prepare("UPDATE settings SET value=? WHERE key='active_week'")
      .run(next.week_id);
    expect((await call("/memory/review", body)).status).toBe(409);
    const fresh = await get();
    expect(fresh.units).toEqual(["U4"]);
    expect(fresh.progress).toEqual([]);
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM memory_progress WHERE week_id=?")
        .get(week.week_id)?.n,
    ).toBe(1);
    expect(db.native.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("requires N distinct cards on the server; duplicate reviews cannot increase the target count", async () => {
    const { db, call, get } = await fixture();
    db.native
      .prepare("UPDATE weeks SET content=? WHERE id=?")
      .run(JSON.stringify({ ...week, memory_required_count: 3 }), week.week_id);
    const deck = await get();
    const answer = {
      week_id: week.week_id,
      question_id: week.stage1_base[0].id,
      answer: week.stage1_base[0].answer,
      duration_ms: 5000,
    };
    expect((await call("/answer", answer)).status).toBe(403);
    expect(
      (await call("/ladder/next", { mode: "practice", pool: "core" })).status,
    ).toBe(403);
    const mark = (i: number, status = "known") =>
      call("/memory/review", {
        week_id: deck.week_id,
        card_id: deck.cards[i].id,
        meaning: status === "known" ? deck.cards[i].zh : "错误释义",
      });
    await Promise.all([mark(0), mark(0), mark(0)]);
    await mark(0, "again");
    expect(memorySummary(await get())).toMatchObject({
      known: 0,
      passed: 1,
      required: 3,
      unlocked: false,
    });
    await mark(1);
    expect((await call("/answer", answer)).status).toBe(403);
    await mark(2);
    expect(memorySummary(await get())).toMatchObject({
      passed: 3,
      required: 3,
      unlocked: true,
    });
    expect((await call("/answer", answer)).status).toBe(200);
    await mark(1, "again");
    expect(memorySummary(await get()).unlocked).toBe(true);
    expect(db.native.prepare("SELECT COUNT(*) n FROM attempts").get()?.n).toBe(
      1,
    );
  });

  it("keeps all-known cards available to repeat and caps N to a short unit without unlocking an empty list", () => {
    const deck = buildMemoryDeck(week, bank);
    const data: MemoryResponse = {
      ...deck,
      progress: deck.cards.map((c, i) => ({
        card_id: c.id,
        status: "known",
        reviewed_at: i + 1,
        passed_at: i + 1,
      })),
    };
    expect(pendingMemoryCards(data)).toHaveLength(44);
    expect(pendingMemoryCards(data)[0].id).toBe(deck.cards[0].id);
    data.progress[0].reviewed_at = 1000;
    expect(pendingMemoryCards(data)[0].id).toBe(deck.cards[1].id);
    data.progress[0].status = "again";
    expect(memorySummary(data)).toMatchObject({
      passed: 44,
      known: 43,
      unlocked: true,
    });
    const small = {
      ...buildMemoryDeck({ ...week, memory_unit: "SU2" }, bank),
      progress: [],
    };
    expect(memorySummary(small)).toMatchObject({
      total: 5,
      required: 5,
      unlocked: false,
    });
    expect(memorySummary({ ...small, cards: [] }).unlocked).toBe(false);
    expect(
      weekSchema.safeParse({ ...week, memory_required_count: 0 }).success,
    ).toBe(false);
  });

  it("upgrades a legacy ten-card snapshot without removing progress or counting old-unit words", async () => {
    const { db, get } = await fixture();
    const current = buildMemoryDeck(week, bank);
    const oldCard = bank.cards.find((c) => c.unit === "U2")!;
    const legacy = {
      ...current,
      deck_version: undefined,
      cards: [current.cards[0], oldCard],
    };
    db.native
      .prepare("INSERT INTO memory_decks VALUES(?,?,?,?)")
      .run(week.week_id, "old-bank", JSON.stringify(legacy), 1);
    for (const c of legacy.cards)
      db.native
        .prepare("INSERT INTO memory_progress VALUES(?,?,?,?,?,?)")
        .run("991801", week.week_id, c.id, "known", 1, 1);
    const [a, b] = await Promise.all([get(), get()]);
    expect(a.cards).toEqual(b.cards);
    expect(a.cards).toHaveLength(44);
    expect(a.deck_version).toBe(2);
    expect(memorySummary(a).passed).toBe(1);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM memory_progress").get()?.n,
    ).toBe(2);
  });

  it("supplements the known incomplete full-unit snapshot while preserving passed cards", async () => {
    const { db, get, call } = await fixture();
    const current = await get();
    const incomplete = {
      ...current,
      bank_id: "pep-g7a-vocabulary-20261113-v1",
      cards: current.cards.filter((c) => c.en !== "Flora"),
    };
    db.native
      .prepare("UPDATE memory_decks SET bank_id=?,content=? WHERE week_id=?")
      .run(incomplete.bank_id, JSON.stringify(incomplete), week.week_id);
    db.native
      .prepare("INSERT INTO memory_progress VALUES(?,?,?,?,?,?)")
      .run("991801", week.week_id, current.cards[0].id, "known", 1, 1);
    const [a, b] = await Promise.all([get(), get()]);
    expect(a.cards).toEqual(b.cards);
    expect(a.bank_id).toBe(bank.bank_id);
    expect(a.cards).toHaveLength(44);
    expect(a.cards.at(-1)?.en).toBe("Flora");
    expect(memorySummary(a).passed).toBe(1);
    expect(
      (
        await call("/memory/review", {
          week_id: week.week_id,
          card_id: a.cards.at(-1)!.id,
          meaning: a.cards.at(-1)!.zh,
        })
      ).status,
    ).toBe(200);
    expect(memorySummary(await get()).passed).toBe(2);
  });

  it("starts a fresh weekly target in the same unit and keeps previous-week records", async () => {
    const { db, get, call } = await fixture();
    const deck = await get();
    for (const c of deck.cards.slice(0, 3))
      await call("/memory/review", {
        week_id: week.week_id,
        card_id: c.id,
        meaning: c.zh,
      });
    const next = {
      ...week,
      week_id: "memory-same-unit-next",
      memory_required_count: 2,
    };
    db.native
      .prepare("INSERT INTO weeks VALUES(?,?,?)")
      .run(next.week_id, JSON.stringify(next), Date.now());
    db.native
      .prepare("UPDATE settings SET value=? WHERE key='active_week'")
      .run(next.week_id);
    const fresh = await get();
    expect(fresh.cards).toEqual(deck.cards);
    expect(memorySummary(fresh)).toMatchObject({
      passed: 0,
      required: 2,
      unlocked: false,
    });
    for (const c of fresh.cards.slice(0, 2))
      await call("/memory/review", {
        week_id: next.week_id,
        card_id: c.id,
        meaning: c.zh,
      });
    expect(memorySummary(await get()).unlocked).toBe(true);
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM memory_progress WHERE week_id=?")
        .get(week.week_id)?.n,
    ).toBe(3);
  });

  it("backfills the first-pass timestamp from the previous schema without crediting unfinished cards", async () => {
    const { db, get } = await fixture();
    const deck = await get();
    db.native.exec("ALTER TABLE memory_progress DROP COLUMN passed_at");
    db.native
      .prepare("INSERT INTO memory_progress VALUES(?,?,?,?,?)")
      .run("991801", week.week_id, deck.cards[0].id, "known", 100);
    db.native
      .prepare("INSERT INTO memory_progress VALUES(?,?,?,?,?)")
      .run("991801", week.week_id, deck.cards[1].id, "again", 200);
    db.native.exec(
      readFileSync(resolve("migrations/0008_memory_requirement.sql"), "utf8"),
    );
    const data = await get();
    expect(
      data.progress.find((p) => p.card_id === deck.cards[0].id)?.passed_at,
    ).toBe(100);
    expect(
      data.progress.find((p) => p.card_id === deck.cards[1].id)?.passed_at,
    ).toBeNull();
    expect(memorySummary(data).passed).toBe(1);
    expect(db.native.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
