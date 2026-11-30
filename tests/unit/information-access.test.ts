import { afterEach, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import rawBank from "../../content/ladder-bank.json";
import type { LadderOverview } from "../../shared/ladder";
import { SqliteDatabase } from "../../server/sqlite";
import {
  importAccounts,
  migrate,
  seedProduction,
} from "../../server/production";
import { newSession } from "../../server/auth";
import { handleApi } from "../../server/api";

const databases: SqliteDatabase[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
const reads = [
  "/teacher/classes?cohort=real",
  "/teacher/report?cohort=real",
  "/teacher/review?cohort=real",
  "/teacher/term",
  "/teacher/ladder/summary?cohort=real",
  "/teacher/columns?cohort=real",
  "/teacher/columns/catalog",
];

function snapshot(db: SqliteDatabase) {
  const tables = db.native
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all();
  return Object.fromEntries(
    tables.map(({ name }) => [
      name,
      db.native
        .prepare(`SELECT * FROM "${String(name).replaceAll('"', '""')}"`)
        .all()
        .map((row) => JSON.stringify(row))
        .sort(),
    ]),
  );
}

async function fixture() {
  const db = new SqliteDatabase(":memory:");
  databases.push(db);
  migrate(db, resolve("migrations"));
  seedProduction(db, resolve("content"));
  importAccounts(
    db,
    ["991901", "900000"].map((id) => ({
      id,
      alias: "信息测试",
      salt: "a".repeat(32),
      pin_hash: "b".repeat(64),
    })),
  );
  db.native.exec("UPDATE students SET is_demo=1 WHERE id='900000'");
  db.native.exec(
    "UPDATE learning_columns SET content=json_set(content,'$.status','published'); UPDATE column_lessons SET status='published',content=json_set(content,'$.status','published')",
  );
  const env = { DB: db.asD1(), APP_ENV: "production" };
  const origin = "https://study.example";
  const cookies: Record<string, string> = {};
  for (const id of ["991901", "900000", "teacher"])
    cookies[id] = (
      await newSession(
        new Request(origin),
        env,
        id === "teacher" ? "teacher" : "student",
        id === "teacher" ? null : id,
      )
    ).split(";")[0];
  function call(
    path: string,
    cookie = "",
    method = "GET",
    body?: unknown,
    headers?: Record<string, string>,
  ) {
    return handleApi(
      new Request(origin + "/api" + path, {
        method,
        headers: {
          cookie,
          origin,
          "content-type": "application/json",
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  }
  return { db, cookies, call };
}

describe("public demo entry and shared read-only information", () => {
  it("opens only the existing flagged demo, ignores arbitrary identity input, and retains student privileges", async () => {
    const { db, call } = await fixture();
    const studentsBefore = db.native
      .prepare("SELECT * FROM students ORDER BY id")
      .all();
    const response = await call("/auth/demo", "", "POST", {
      id: "991901",
      role: "teacher",
    });
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly; SameSite=Strict");
    expect(cookie).toContain("; Secure");
    expect(await (await call("/auth/me", cookie)).json()).toMatchObject({
      role: "student",
      id: "900000",
      is_demo: true,
    });
    expect((await call("/teacher/roster", cookie, "POST", [])).status).toBe(
      403,
    );
    expect((await call("/teacher/ladder", cookie)).status).toBe(403);
    expect(
      db.native.prepare("SELECT * FROM students ORDER BY id").all(),
    ).toEqual(studentsBefore);
  });

  it("fails closed when 900000 is unflagged or missing and rejects GET and cross-site login", async () => {
    const { db, call } = await fixture();
    const sessions = db.native.prepare("SELECT COUNT(*) n FROM sessions").get();
    for (const change of [
      "UPDATE students SET is_demo=0 WHERE id='900000'",
      "DELETE FROM students WHERE id='900000'",
    ]) {
      db.native.exec(change);
      const response = await call("/auth/demo", "", "POST");
      expect(response.status).toBe(503);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
    expect((await call("/auth/demo")).status).toBe(404);
    expect(
      (
        await call("/auth/demo", "", "POST", undefined, {
          origin: "https://other.example",
        })
      ).status,
    ).toBe(403);
    // Removing a fixture account cascades its existing session, but no new session is created.
    expect(
      Number(db.native.prepare("SELECT COUNT(*) n FROM sessions").get()?.n),
    ).toBe(Number(sessions?.n) - 1);
  });

  it("requires a session for information reads and leaves every table unchanged for both student types", async () => {
    const { db, cookies, call } = await fixture();
    for (const path of reads) expect((await call(path)).status).toBe(401);
    const before = snapshot(db);
    for (const id of ["991901", "900000"]) {
      for (const path of reads) {
        const response = await call(path, cookies[id]);
        expect(response.status, path).toBe(200);
        const body = await response.text();
        expect(body).not.toMatch(
          /"(?:pin|pin_hash|salt|password|current_bank|next_bank)"\s*:/,
        );
        if (path.startsWith("/teacher/report")) {
          const report = JSON.parse(body);
          for (const q of [
            ...report.week.stage1_base,
            ...report.week.stage2_grammar,
          ])
            expect(q).not.toHaveProperty("answer");
        }
      }
      expect(await (await call("/auth/me", cookies[id])).json()).toMatchObject({
        role: "student",
        id,
      });
    }
    expect(snapshot(db)).toEqual(before);
  });

  it("keeps management APIs and answer banks teacher-only for every student, including method changes", async () => {
    const { db, cookies, call } = await fixture();
    const before = snapshot(db);
    for (const id of ["991901", "900000"]) {
      for (const path of [
        "/teacher/content",
        "/teacher/planned-week",
        "/teacher/ladder",
        "/teacher/ai",
      ])
        expect((await call(path, cookies[id])).status, path).toBe(403);
      for (const path of [
        "/teacher/roster",
        "/teacher/classes",
        "/teacher/import",
        "/teacher/term",
        "/teacher/memory-requirements",
        "/teacher/ladder/bank",
        "/teacher/ai/draft",
        "/teacher/columns/import",
        "/teacher/columns/check",
      ])
        expect((await call(path, cookies[id], "POST", {})).status, path).toBe(
          403,
        );
      for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD"])
        for (const path of reads)
          expect(
            (await call(path, cookies[id], method)).status,
            `${method} ${path}`,
          ).toBe(403);
    }
    expect(snapshot(db)).toEqual(before);
    expect(
      (
        await call("/teacher/roster", cookies.teacher, "POST", [
          { id: "991902", alias: "管理测试", pin: "432198" },
        ])
      ).status,
    ).toBe(201);
    expect((await call("/teacher/content", cookies.teacher)).status).toBe(200);
  });

  it("reads an expired ladder season without settling it, expiring tickets or enrolling anyone", async () => {
    const { db, cookies, call } = await fixture();
    expect(
      await (await call("/teacher/ladder/summary", cookies["900000"])).json(),
    ).toEqual({ overview: null });
    const now = Date.now();
    const bank = JSON.stringify(rawBank);
    db.native
      .prepare("INSERT INTO ladder_seasons VALUES(?,?,?,?,NULL)")
      .run("past", now - 200000, now - 100000, bank);
    db.native
      .prepare(
        "INSERT INTO ladder_entries VALUES('entry','past','991901','real',1,?)",
      )
      .run(now - 190000);
    db.native
      .prepare(
        "INSERT INTO ladder_tickets(id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at) VALUES('open','991901','past',?,'core','ranked','2026-01-01',?,?,?)",
      )
      .run(
        rawBank.questions[0].id,
        JSON.stringify(rawBank.questions[0]),
        now - 150000,
        now - 100000,
      );
    // A future scheduled season must not hide the latest existing results.
    db.native
      .prepare("INSERT INTO ladder_seasons VALUES(?,?,?,?,NULL)")
      .run("future", now + 100000, now + 200000, bank);
    const before = snapshot(db);
    for (const id of ["991901", "900000", "teacher"]) {
      const response = await call(
        "/teacher/ladder/summary?cohort=real",
        cookies[id],
      );
      expect(response.status).toBe(200);
      const data = (await response.json()) as { overview: LadderOverview };
      expect(data.overview.season.id).toBe("past");
      expect(data.overview.participants).toBe(1);
      expect(data.overview.leaderboard).toHaveLength(1);
      expect(JSON.stringify(data)).not.toMatch(
        /"(?:answer|explanation|question_content|current_bank|next_bank)"\s*:/,
      );
    }
    expect(snapshot(db)).toEqual(before);
  });
});
