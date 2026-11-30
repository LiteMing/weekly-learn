import { afterEach, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import rawWeek from "../../content/demo-week.json";
import { SqliteDatabase } from "../../server/sqlite";
import {
  importAccounts,
  migrate,
  seedProduction,
} from "../../server/production";
import { newSession } from "../../server/auth";
import { handleApi } from "../../server/api";

const databases: SqliteDatabase[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
});

async function fixture() {
  const db = new SqliteDatabase(":memory:");
  databases.push(db);
  migrate(db, resolve("migrations"));
  seedProduction(db, resolve("content"));
  importAccounts(
    db,
    ["991701", "991702"].map((id) => ({
      id,
      alias: "预览测试",
      salt: "a".repeat(32),
      pin_hash: "b".repeat(64),
    })),
  );
  db.native.prepare("UPDATE students SET is_demo=1 WHERE id=?").run("991701");
  const env = { DB: db.asD1(), APP_ENV: "production" };
  const origin = "http://127.0.0.1:18089";
  const cookies: Record<string, string> = {};
  for (const id of ["991701", "991702"])
    cookies[id] = (
      await newSession(new Request(origin), env, "student", id)
    ).split(";")[0];
  async function api(id: string, path: string, body?: unknown) {
    return handleApi(
      new Request(origin + "/api" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          cookie: cookies[id],
          origin,
          "content-type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  }
  return { db, api };
}

describe("demo account component access", () => {
  it("opens every student stage for demos without inventing completion or changing ordinary accounts", async () => {
    const { db, api } = await fixture();
    expect(await (await api("991701", "/learning-path")).json()).toMatchObject({
      preview_access: true,
      week_done: 0,
      week_total: 10,
      ladder_done: 0,
      ladder_unlocked: true,
      review_unlocked: true,
    });
    expect(
      await (await api("991702", "/learning-path?preview_access=true")).json(),
    ).toMatchObject({
      preview_access: false,
      week_done: 0,
      ladder_unlocked: false,
      review_unlocked: false,
    });
    expect(await (await api("991701", "/week")).json()).toMatchObject({
      preview_access: true,
      progress: [],
    });
    expect(await (await api("991702", "/week")).json()).toMatchObject({
      preview_access: false,
      progress: [],
    });
    expect(db.native.prepare("SELECT COUNT(*) n FROM attempts").get()?.n).toBe(
      0,
    );
    expect(db.native.prepare("SELECT COUNT(*) n FROM writings").get()?.n).toBe(
      0,
    );
  });

  it("allows demo grammar and writing before earlier stages, with the same server guards for real students", async () => {
    const { db, api } = await fixture();
    const question = rawWeek.stage2_grammar[0];
    const answer = {
      week_id: rawWeek.week_id,
      question_id: question.id,
      answer: question.answer,
      duration_ms: 5000,
      preview_access: true,
    };
    expect((await api("991702", "/answer", answer)).status).toBe(403);
    expect((await api("991701", "/answer", answer)).status).toBe(200);
    const writing = {
      week_id: rawWeek.week_id,
      text: "There is a gym. It is next to the hall. There are two trees.",
      preview_access: true,
    };
    expect((await api("991702", "/ai-grade", writing)).status).toBe(403);
    const response = await api("991701", "/ai-grade", writing);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ mode: "rules" });
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM attempts WHERE student_id='991702'")
        .get()?.n,
    ).toBe(0);
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM attempts WHERE student_id='991701'")
        .get()?.n,
    ).toBe(1);
    expect((await api("991701", "/teacher/report")).status).toBe(200);
  });
});
