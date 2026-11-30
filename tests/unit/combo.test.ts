import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import rawBank from "../../content/ladder-bank.json";
import {
  chinaCalendar,
  comboMultiplierTenths,
  comboScore,
  questionBaseScore,
  ladderBankSchema,
  ladderTier,
  type LadderAnswer,
  type LadderOverview,
  type LadderTicket,
  type PlayMode,
  type Pool,
} from "../../shared/ladder";
import { SqliteDatabase } from "../../server/sqlite";
import {
  importAccounts,
  migrate,
  seedProduction,
} from "../../server/production";
import { handleApi } from "../../server/api";
import { newSession } from "../../server/auth";

const bank = ladderBankSchema.parse(rawBank);
const databases: SqliteDatabase[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  vi.useRealTimers();
});
async function fixture(tinyBank = false) {
  const db = new SqliteDatabase(":memory:");
  databases.push(db);
  migrate(db, resolve("migrations"));
  seedProduction(db, resolve("content"));
  if (tinyBank)
    db.native.prepare("UPDATE ladder_banks SET content=?").run(
      JSON.stringify({
        ...bank,
        questions: (["core", "preview", "extension"] as Pool[]).map((pool) =>
          bank.questions.find((q) => q.pool === pool)!,
        ),
      }),
    );
  importAccounts(db, [
    {
      id: "991901",
      alias: "连击测试",
      salt: "a".repeat(32),
      pin_hash: "b".repeat(64),
    },
  ]);
  const env = { DB: db.asD1(), APP_ENV: "production" };
  const origin = "http://127.0.0.1:18089";
  const cookie = (
    await newSession(new Request(origin), env, "student", "991901")
  ).split(";")[0];
  async function api<T>(path: string, body?: unknown): Promise<T> {
    const response = await handleApi(
      new Request(origin + "/api" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(200);
    return result as T;
  }
  async function next(mode: PlayMode = "ranked", pool: Pool = "core") {
    const ticket = await api<LadderTicket>("/ladder/next", { mode, pool });
    db.native
      .prepare("UPDATE ladder_tickets SET issued_at=? WHERE id=?")
      .run(Date.now() - 2000, ticket.id);
    return ticket;
  }
  async function answer(ticket: LadderTicket, correct = true) {
    const q = bank.questions.find((q) => q.id === ticket.question.id)!;
    const value = correct
      ? q.answer
      : q.type === "choice"
        ? q.options.find((word) => word !== q.answer)
        : [...q.answer].reverse();
    return api<LadderAnswer>("/ladder/answer", {
      ticket_id: ticket.id,
      answer: value,
      score: 99999,
      streak: 999,
    });
  }
  const memory =
    await api<import("../../shared/memory").MemoryResponse>("/memory");
  for (const card of memory.cards.slice(0, memory.required_count))
    await api("/memory/review", {
      week_id: memory.week_id,
      card_id: card.id,
      meaning: card.zh,
    });
  return { db, api, next, answer };
}

describe("ladder combo rewards", () => {
  it("advances the arena tier at exact weekly score boundaries", () => {
    expect(ladderTier(0)).toMatchObject({
      name: "青铜探险家",
      progress: 0,
      next: { minimum: 200 },
    });
    expect(ladderTier(199).name).toBe("青铜探险家");
    expect(ladderTier(200)).toMatchObject({ name: "白银守卫者", progress: 0 });
    expect(ladderTier(750)).toMatchObject({
      name: "黄金领航员",
      progress: 0.5,
    });
    expect(ladderTier(2000)).toMatchObject({
      name: "巅峰传说",
      progress: 1,
      next: null,
    });
  });
  it("matches the reference multiplier with integer rounding and a 2.5x ceiling", () => {
    expect(
      Array.from({ length: 10 }, (_, i) => comboMultiplierTenths(i + 1)),
    ).toEqual([10, 12, 14, 16, 18, 20, 22, 24, 25, 25]);
    expect(comboScore(10, 3)).toEqual({
      base_score: 10,
      bonus_score: 4,
      score: 14,
      multiplier: 1.4,
    });
    expect(comboScore(12, 3).score).toBe(17);
    expect(comboScore(15, 100).score).toBe(38);
  });

  it("awards the real bonus atomically, survives replay, changes pools and previews the same score", async () => {
    const { api, next, answer } = await fixture();
    let total = 0;
    for (let n = 1; n <= 10; n++) {
      const pool = (["core", "preview", "extension"] as Pool[])[(n - 1) % 3];
      const base = { core: 10, preview: 12, extension: 15 }[pool];
      const ticket = await next("ranked", pool);
      expect(ticket.potential_score).toBe(comboScore(base, n).score);
      const results = await Promise.all([answer(ticket), answer(ticket)]);
      expect(results.map((r) => r.replayed).sort()).toEqual([false, true]);
      for (const result of results)
        expect(result).toMatchObject({
          ...comboScore(base, n),
          streak: n,
          previous_streak: n - 1,
        });
      total += comboScore(base, n).score;
      const overview = await api<LadderOverview>("/ladder");
      expect(overview.me?.rating).toBe(total);
      expect(overview.combo.ranked).toEqual({ current: n, best: n });
      expect(overview.me?.best_streak).toBe(n);
    }
  });

  it("honours explicit withdrawal and resets wrong, abandoned and expired attempts", async () => {
    const { db, api, next, answer } = await fixture();
    await answer(await next());
    await answer(await next());
    const ranked = (await api<LadderOverview>("/ladder")).me!.rating;
    await api("/ladder/leave", {});
    for (let i = 0; i < 3; i++) {
      const result = await answer(await next("practice"));
      expect(result).toMatchObject({
        score: 0,
        bonus_score: 0,
        multiplier: 1,
        streak: i + 1,
      });
    }
    let overview = await api<LadderOverview>("/ladder");
    expect(overview.combo.ranked.current).toBe(2);
    expect(overview.combo.practice.current).toBe(3);
    expect(overview.me).toBeNull();
    expect(
      db.native
        .prepare(
          "SELECT SUM(score) total FROM ladder_tickets WHERE mode='ranked'",
        )
        .get()?.total,
    ).toBe(ranked);
    expect(await answer(await next("practice"), false)).toMatchObject({
      streak: 0,
      previous_streak: 3,
      score: 0,
    });
    await api("/ladder/join", {});
    expect(await answer(await next(), false)).toMatchObject({
      streak: 0,
      previous_streak: 2,
      score: 0,
    });
    await answer(await next());
    const abandoned = await next();
    await api("/ladder/abandon", { ticket_id: abandoned.id });
    expect((await api<LadderOverview>("/ladder")).combo.ranked).toEqual({
      current: 0,
      best: 2,
    });
    await answer(await next());
    const expired = await next();
    db.native
      .prepare("UPDATE ladder_tickets SET expires_at=? WHERE id=?")
      .run(Date.now() - 1, expired.id);
    overview = await api<LadderOverview>("/ladder");
    expect(overview.combo.ranked.current).toBe(0);
    expect(overview.combo.ranked.best).toBe(2);
    expect(overview.active_ticket).toBeNull();
    // A subsequent week gets a fresh chain without clearing prior scores.
    const nextWeek = chinaCalendar(Date.now()).end + 1000;
    db.native.prepare("UPDATE sessions SET expires_at=?").run(nextWeek + 60000);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(nextWeek);
    const fresh = await api<LadderOverview>("/ladder");
    expect(fresh.season.id).not.toBe(overview.season.id);
    expect(fresh.combo.ranked.current).toBe(0);
    expect(fresh.me?.rating).toBe(0);
    expect(
      db.native
        .prepare(
          "SELECT SUM(score) AS score FROM ladder_tickets WHERE mode='ranked'",
        )
        .get()?.score,
    ).toBeGreaterThan(0);
  });

  it("scores beyond twenty daily attempts, repeats indefinitely at half base and settles each ticket only once", async () => {
    const { api, next, answer } = await fixture(true);
    let total = 0;
    const seen = new Set<string>();
    for (let n = 1; n <= 27; n++) {
      // Legacy clients requesting practice must also receive scoring tickets.
      const ticket = await next(n % 2 ? "practice" : "ranked");
      expect(ticket.mode).toBe("ranked");
      expect(ticket.repeat_question).toBe(n > 1);
      const base = n === 1 ? 10 : 5;
      expect(ticket.base_score).toBe(base);
      const expected = comboScore(base, n);
      expect(ticket.potential_score).toBe(expected.score);
      seen.add(ticket.question.id);
      const [first, duplicate] = await Promise.all([
        answer(ticket),
        answer(ticket),
      ]);
      expect([first.replayed, duplicate.replayed].sort()).toEqual([
        false,
        true,
      ]);
      expect(first).toMatchObject({ ...expected, repeat_question: n > 1 });
      total += expected.score;
    }
    const state = await api<LadderOverview>("/ladder");
    expect(state.daily_limit).toBeNull();
    expect(state.daily_used).toBe(27);
    expect(state.me?.rating).toBe(total);
    expect(state.me?.answered).toBe(27);
    expect(state.combo.ranked.current).toBe(27);
    expect(seen.size).toBe(1);
  });

  it("reduces repeated and previewed bases in all pools, keeps a preview stable and persists the advertised score", async () => {
    const { api, next, answer } = await fixture(true);
    let n = 0;
    for (const pool of ["core", "preview", "extension"] as Pool[]) {
      const preview = await api<{ id: string }>("/ladder/preview", { pool });
      const ticket = await next("ranked", pool);
      expect(ticket.question.id).toBe(preview.id);
      expect(ticket.repeat_question).toBe(true);
      expect(ticket.base_score).toBe(questionBaseScore(pool, true));
      const resumed = (await api<LadderOverview>("/ladder")).active_ticket!;
      expect(resumed).toMatchObject({
        id: ticket.id,
        potential_score: ticket.potential_score,
        base_score: ticket.base_score,
        repeat_question: true,
      });
      const result = await answer(ticket);
      expect(result.score).toBe(
        comboScore(questionBaseScore(pool, true), ++n).score,
      );
      expect(result.score).toBe(ticket.potential_score);
      expect(result.score).toBeGreaterThan(0);
    }
  });

  it("continues an old open free-practice ticket as scoring, without changing its id or completed history", async () => {
    const { db, api, next, answer } = await fixture(true);
    await answer(await next());
    const history = db.native
      .prepare("SELECT * FROM ladder_tickets WHERE submitted_at IS NOT NULL")
      .all();
    const open = await next("practice");
    db.native
      .prepare(
        "UPDATE ladder_tickets SET mode='practice',reward_base=NULL,repeat_question=0 WHERE id=?",
      )
      .run(open.id);
    // Direct old-tab submission works even without refreshing the overview first.
    const result = await answer(open);
    expect(result).toMatchObject({
      score: 6,
      base_score: 5,
      streak: 2,
      repeat_question: true,
    });
    expect(
      db.native
        .prepare("SELECT * FROM ladder_tickets WHERE id=?")
        .get(history[0].id!),
    ).toEqual(history[0]);
    expect((await api<LadderOverview>("/ladder")).me?.rating).toBe(16);
  });

  it("upgrades only an unfinished withdrawn practice ticket when the student rejoins", async () => {
    const { db, api, next, answer } = await fixture(true);
    await api<LadderOverview>("/ladder");
    await api("/ladder/leave", {});
    const practice = await next("practice");
    expect(practice.mode).toBe("practice");
    await answer(practice);
    const history = db.native
      .prepare("SELECT * FROM ladder_tickets WHERE id=?")
      .get(practice.id);
    const open = await next("practice");
    const rejoined = await api<LadderOverview>("/ladder/join", {});
    expect(rejoined.active_ticket).toMatchObject({
      id: open.id,
      mode: "ranked",
      repeat_question: true,
      potential_score: 5,
    });
    expect(await answer(open)).toMatchObject({ score: 5, streak: 1 });
    expect(
      db.native
        .prepare("SELECT * FROM ladder_tickets WHERE id=?")
        .get(practice.id),
    ).toEqual(history);
  });

  it("migrates existing scored and open tickets without changing scores, rowids or unique guards", () => {
    const db = new SqliteDatabase(":memory:");
    databases.push(db);
    for (const name of [
      "0001_initial.sql",
      "0002_ladder.sql",
      "0003_term_review.sql",
    ])
      db.native.exec(readFileSync(`migrations/${name}`, "utf8"));
    db.native.exec(
      "INSERT INTO students VALUES('991901','迁移测试','hash','salt',0); INSERT INTO ladder_seasons VALUES('legacy',0,9999999999999,'{}',NULL)",
    );
    const insert = db.native.prepare(
      "INSERT INTO ladder_tickets(rowid,id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at,submitted_at,correct,score) VALUES(?,?,'991901','legacy',?,'core','ranked','day','{}',0,9999999999999,?,?,?)",
    );
    insert.run(12, "old", "q1", 1000, 1, 10);
    insert.run(19, "open", "q2", null, null, 0);
    db.transaction(() =>
      db.native.exec(readFileSync("migrations/0004_ladder_combo.sql", "utf8")),
    );
    expect(
      db.native
        .prepare(
          "SELECT rowid,score,base_score,bonus_score,streak_after FROM ladder_tickets ORDER BY rowid",
        )
        .all()
        .map((row) => ({ ...row })),
    ).toEqual([
      { rowid: 12, score: 10, base_score: 10, bonus_score: 0, streak_after: 0 },
      { rowid: 19, score: 0, base_score: 0, bonus_score: 0, streak_after: 0 },
    ]);
    expect(() => insert.run(20, "another", "q3", null, null, 0)).toThrow();
    expect(db.native.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    const before = db.native
      .prepare("SELECT rowid,* FROM ladder_tickets ORDER BY rowid")
      .all();
    db.native.exec(
      readFileSync("migrations/0011_ladder_unlimited.sql", "utf8"),
    );
    const after = db.native
      .prepare("SELECT rowid,* FROM ladder_tickets ORDER BY rowid")
      .all();
    expect(
      after.map(({ repeat_question, reward_base, ...old }) => old),
    ).toEqual(before);
    expect(
      after.every(
        (row) => row.repeat_question === 0 && row.reward_base === null,
      ),
    ).toBe(true);
    db.native
      .prepare(
        "UPDATE ladder_tickets SET submitted_at=2000,abandoned=1 WHERE id='open'",
      )
      .run();
    expect(() => insert.run(20, "repeat", "q1", null, null, 0)).not.toThrow();
    expect(() => insert.run(21, "second-open", "q1", null, null, 0)).toThrow();
  });
});
