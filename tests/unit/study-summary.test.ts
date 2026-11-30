import { afterEach, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import rawWeek from "../../content/demo-week.json";
import rawBank from "../../content/vocabulary.json";
import { chinaCalendar } from "../../shared/ladder";
import { weekSchema } from "../../shared/content";
import type { StudySummary } from "../../shared/types";
import { SqliteDatabase } from "../../server/sqlite";
import {
  migrate,
  seedProduction,
  importAccounts,
} from "../../server/production";
import { newSession } from "../../server/auth";
import { handleApi } from "../../server/api";
import { studySummary } from "../../server/study-summary";
import { studentMemory } from "../../server/memory";

const databases: SqliteDatabase[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));

async function fixture() {
  const db = new SqliteDatabase(":memory:");
  databases.push(db);
  migrate(db, resolve("migrations"));
  seedProduction(db, resolve("content"));
  importAccounts(
    db,
    ["992601", "992602"].map((id) => ({
      id,
      alias: "学习概览测试",
      salt: "a".repeat(32),
      pin_hash: "b".repeat(64),
    })),
  );
  const env = { DB: db.asD1(), APP_ENV: "local" };
  const origin = "http://127.0.0.1:18089";
  async function cookie(id: string) {
    return (
      await newSession(
        new Request(origin),
        env,
        id === "teacher" ? "teacher" : "student",
        id === "teacher" ? null : id,
      )
    ).split(";")[0];
  }
  return { db, env, cookie, origin };
}

describe("student learning overview", () => {
  it("reports real zeros and only counts columns visible in this environment without creating records", async () => {
    const { db, env } = await fixture();
    const before = db.native
      .prepare("SELECT COUNT(*) n FROM ladder_entries")
      .get()?.n;
    const local = await studySummary(env, "992601");
    expect(local.questions).toEqual({
      total: 0,
      weekly: 0,
      ladder: 0,
      columns: 0,
    });
    expect(local.words).toBe(0);
    expect(local.ladder.score).toBe(0);
    expect(local.columns).toEqual({ total: 2, unseen: 2 });
    expect(
      (await studySummary({ ...env, APP_ENV: "production" }, "992601")).columns,
    ).toEqual({ total: 0, unseen: 0 });
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM ladder_entries").get()?.n,
    ).toBe(before);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM memory_decks").get()?.n,
    ).toBe(0);
  });

  it("counts submitted practice, deduplicates corrections and remembered words, and separates current scores from history", async () => {
    const { db, env } = await fixture();
    const week = weekSchema.parse(rawWeek);
    await studentMemory(env, "992601", week);
    db.native
      .prepare("INSERT INTO weeks VALUES(?,?,?)")
      .run(
        "summary-prior",
        JSON.stringify({ ...week, week_id: "summary-prior" }),
        1,
      );
    await studentMemory(env, "992601", { ...week, week_id: "summary-prior" });
    const answer = db.native.prepare(
      "INSERT INTO attempts(student_id,week_id,question_id,attempt_no,answer,correct,duration_ms,rapid,created_at,retry_after) VALUES(?,?,?,?,?,1,5000,0,1,0)",
    );
    for (const [weekId, questionId, attempt] of [
      [week.week_id, "q1", 1],
      [week.week_id, "q1", 2],
      [week.week_id, "q2", 1],
      ["summary-prior", "q1", 1],
    ] as const)
      answer.run("992601", weekId, questionId, attempt, '"test"');
    answer.run("992602", week.week_id, "private-other-student", 1, '"test"');
    const now = Date.UTC(2026, 10, 15, 10);
    const season = chinaCalendar(now).seasonId;
    for (const id of [season, "prior-season"])
      db.native
        .prepare("INSERT INTO ladder_seasons VALUES(?,?,?,?,NULL)")
        .run(id, now - 1000, now + 10000, "{}");
    const ticket = (
      id: string,
      mode: string,
      score: number,
      seasonId = season,
      submitted = true,
      abandoned = 0,
      student = "992601",
    ) =>
      db.native
        .prepare(
          "INSERT INTO ladder_tickets(id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at,submitted_at,abandoned,answer,correct,score) VALUES(?,?,?,?,'core',?,'2026-11-15','{}',?,?,?,?,?,1,?)",
        )
        .run(
          id,
          student,
          seasonId,
          id,
          mode,
          now - 1000,
          now + 10000,
          submitted ? now : null,
          abandoned,
          submitted ? '"test"' : null,
          score,
        );
    ticket("current-ranked", "ranked", 10);
    ticket("current-practice", "practice", 0);
    ticket("prior-ranked", "ranked", 15, "prior-season");
    ticket("abandoned", "practice", 0, season, true, 1);
    ticket("open", "practice", 0, season, false);
    ticket("other-student", "ranked", 38, season, true, 0, "992602");
    db.native
      .prepare("INSERT INTO ladder_previews VALUES(?,?,?,?)")
      .run(season, "992601", "preview-only", now);
    db.native
      .prepare("INSERT INTO ladder_rewards VALUES(?,?,?,?,?,?)")
      .run("prior-season", "992601", 1, 15, 100, now);
    const words = rawBank.cards.filter((c) => c.unit === "U3");
    const mark = db.native.prepare(
      "INSERT INTO memory_progress VALUES(?,?,?,?,?,?)",
    );
    mark.run("992601", week.week_id, words[0].id, "known", 1, 1);
    mark.run("992601", "summary-prior", words[0].id, "known", 1, 1);
    mark.run("992601", week.week_id, words[1].id, "again", 1, 1);
    mark.run("992601", week.week_id, words[2].id, "again", 1, null);
    mark.run("992602", week.week_id, words[2].id, "known", 1, 1);
    const lesson = db.native
      .prepare(
        "SELECT column_id,id,version FROM column_lessons ORDER BY column_id,sort_order LIMIT 1",
      )
      .get()!;
    db.native
      .prepare(
        "INSERT INTO column_step_progress(student_id,column_id,lesson_id,lesson_version,step_id,last_visited_at) VALUES(?,?,?,?,?,?)",
      )
      .run("992601", lesson.column_id, lesson.id, lesson.version, "seen", now);
    const response = db.native.prepare(
      "INSERT INTO column_responses(student_id,column_id,lesson_id,lesson_version,step_id,request_id,response_type,answer,correct,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,1,5000,?)",
    );
    response.run(
      "992601",
      lesson.column_id,
      lesson.id,
      lesson.version,
      "practice",
      "first",
      "answer",
      JSON.stringify("test"),
      now,
    );
    response.run(
      "992601",
      lesson.column_id,
      lesson.id,
      lesson.version,
      "practice",
      "retry",
      "answer",
      JSON.stringify("test"),
      now,
    );
    response.run(
      "992601",
      lesson.column_id,
      lesson.id,
      lesson.version,
      "reflection",
      "reflection",
      "reflection",
      JSON.stringify("test"),
      now,
    );
    const summary = await studySummary(env, "992601", now);
    expect(summary).toEqual({
      questions: { total: 7, weekly: 3, ladder: 3, columns: 1 },
      ladder: { season_id: season, score: 10 },
      words: 2,
      columns: { total: 2, unseen: 1 },
    });
    const tomorrow = await studySummary(env, "992601", now + 86400000);
    expect(tomorrow.ladder.score).toBe(0);
    expect(tomorrow.questions.total).toBe(7);
    expect(tomorrow.words).toBe(2);
  });

  it("requires a student session and ignores attempts to request another student's overview", async () => {
    const { db, env, origin, cookie } = await fixture();
    await studentMemory(env, "992602", weekSchema.parse(rawWeek));
    db.native
      .prepare("INSERT INTO memory_progress VALUES(?,?,?,?,?,?)")
      .run("992602", rawWeek.week_id, rawBank.cards[0].id, "known", 1, 1);
    const request = (token = "") =>
      handleApi(
        new Request(origin + "/api/review/summary?student_id=992602", {
          headers: { cookie: token },
        }),
        env,
      );
    expect((await request()).status).toBe(401);
    expect((await request(await cookie("teacher"))).status).toBe(403);
    const response = await request(await cookie("992601"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(((await response.json()) as StudySummary).words).toBe(0);
    expect(
      ((await (await request(await cookie("992602"))).json()) as StudySummary)
        .words,
    ).toBe(1);
  });
});
