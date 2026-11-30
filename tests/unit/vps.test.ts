import { afterEach, describe, expect, it } from "vitest";
import { pbkdf2Sync } from "node:crypto";
import { resolve } from "node:path";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { SqliteDatabase } from "../../server/sqlite";
import {
  importAccounts,
  migrate,
  seedProduction,
} from "../../server/production";
import { createAppServer, toWebRequest } from "../../server/node-host";

const databases: SqliteDatabase[] = [];
const database = () => {
  const db = new SqliteDatabase(":memory:");
  databases.push(db);
  return db;
};
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
});
const account = {
  id: "999991",
  alias: "部署验证",
  salt: "abcdef0123456789abcdef0123456789",
  pin_hash: pbkdf2Sync(
    "829371",
    "abcdef0123456789abcdef0123456789",
    100000,
    32,
    "sha256",
  ).toString("hex"),
};

describe("VPS SQLite deployment runtime", () => {
  it("supports bindings, mutation metadata, RETURNING and atomic batch rollback", async () => {
    const db = database();
    db.native.exec("CREATE TABLE example(id TEXT PRIMARY KEY,n INTEGER)");
    expect(
      (await db.prepare("INSERT INTO example VALUES(?,?)").bind("a", 1).run())
        .meta.changes,
    ).toBe(1);
    expect(
      await db
        .prepare("UPDATE example SET n=n+1 WHERE id=? RETURNING n")
        .bind("a")
        .first(),
    ).toEqual({ n: 2 });
    const result = await db.batch([
      db.prepare("UPDATE example SET n=3 WHERE id='a' RETURNING n"),
      db.prepare("INSERT INTO example VALUES('b',4)"),
    ]);
    expect(result[0].results).toEqual([{ n: 3 }]);
    await expect(
      db.batch([
        db.prepare("UPDATE example SET n=999 WHERE id='a'"),
        db.prepare("INSERT INTO example VALUES('b',5)"),
      ]),
    ).rejects.toThrow();
    expect(
      await db.prepare("SELECT n FROM example WHERE id='a'").first("n"),
    ).toBe(3);
  });

  it("migrates and seeds idempotently without fake students or overwriting teacher content", () => {
    const db = database();
    migrate(db, resolve("migrations"));
    const seeded = seedProduction(db, resolve("content"));
    expect(seeded).toEqual({ weeks: 8, ladder_questions: 106 });
    expect(db.native.prepare("SELECT COUNT(*) n FROM students").get()?.n).toBe(
      0,
    );
    db.native.exec(
      "UPDATE settings SET value='custom' WHERE key='active_week'; UPDATE weeks SET content='teacher edit'",
    );
    migrate(db, resolve("migrations"));
    seedProduction(db, resolve("content"));
    expect(
      db.native
        .prepare("SELECT value FROM settings WHERE key='active_week'")
        .get()?.value,
    ).toBe("custom");
    expect(
      db.native.prepare("SELECT DISTINCT content FROM weeks").all(),
    ).toHaveLength(1);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM schema_migrations").get()?.n,
    ).toBe(18);
    expect(importAccounts(db, [account])).toEqual({ added: 1, matched: 0 });
    expect(importAccounts(db, [account])).toEqual({ added: 0, matched: 1 });
    expect(() =>
      importAccounts(db, [
        { ...account, id: "999992" },
        { ...account, pin_hash: "0".repeat(64) },
      ]),
    ).toThrow();
    expect(db.native.prepare("SELECT COUNT(*) n FROM students").get()?.n).toBe(
      1,
    );
    expect(() =>
      importAccounts(db, [{ ...account, name: "not allowed" }]),
    ).toThrow();
  });

  it("fixes origin and client address using only the configured proxy policy", () => {
    const incoming = {
      url: "//attacker.example/api/config",
      method: "GET",
      socket: { remoteAddress: "127.0.0.1" },
      headers: {
        host: "attacker.example",
        "cf-connecting-ip": "spoofed",
        "x-real-ip": "192.0.2.7",
        "x-forwarded-proto": "https",
      },
    } as unknown as IncomingMessage;
    const direct = toWebRequest(incoming, "http://203.0.113.10", false);
    expect(new URL(direct.url).origin).toBe("http://203.0.113.10");
    expect(direct.headers.get("cf-connecting-ip")).toBe("127.0.0.1");
    expect(direct.headers.get("x-forwarded-proto")).toBeNull();
    const proxied = toWebRequest(incoming, "http://203.0.113.10", true);
    expect(proxied.headers.get("cf-connecting-ip")).toBe("192.0.2.7");
  });

  it("runs real production login, guards and weekly completion on native SQLite", async () => {
    const db = database();
    migrate(db, resolve("migrations"));
    seedProduction(db, resolve("content"));
    importAccounts(db, [account]);
    const password = "Local-test-teacher-2026!";
    // Explicit test origin equals the browser address, even though the HTTP listener is ephemeral.
    const origin = "http://127.0.0.1:18089";
    const server = createAppServer(
      { DB: db.asD1(), APP_ENV: "production", TEACHER_PASSWORD: password },
      { origin, webRoot: resolve("public") },
    );
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (path: string, data: unknown, cookie = "", from = origin) =>
      fetch(base + path, {
        method: "POST",
        headers: { "content-type": "application/json", origin: from, cookie },
        body: JSON.stringify(data),
      });
    try {
      expect(
        (
          await post(
            "/api/auth/login",
            { role: "student", id: account.id, pin: "829371" },
            "",
            "https://attacker.example",
          )
        ).status,
      ).toBe(403);
      const login = await post("/api/auth/login", {
        role: "student",
        id: account.id,
        pin: "829371",
      });
      expect(login.status).toBe(200);
      const cookie = login.headers.get("set-cookie")!.split(";")[0];
      expect(login.headers.get("set-cookie")).toContain("HttpOnly");
      const get = (path: string) => fetch(base + path, { headers: { cookie } });
      expect((await get("/api/teacher/report")).status).toBe(200);
      expect(await (await get("/api/config")).json()).toMatchObject({
        ai_mode: "rules",
      });
      const raw = db.native
        .prepare(
          "SELECT content FROM weeks WHERE id=(SELECT value FROM settings WHERE key='active_week')",
        )
        .get()!;
      const week = JSON.parse(raw.content as string);
      const memory = (await (
        await get("/api/memory")
      ).json()) as import("../../shared/memory").MemoryResponse;
      for (const card of memory.cards.slice(0, memory.required_count))
        expect(
          (
            await post(
              "/api/memory/review",
              { week_id: memory.week_id, card_id: card.id, meaning: card.zh },
              cookie,
            )
          ).status,
        ).toBe(200);
      for (const question of [...week.stage1_base, ...week.stage2_grammar]) {
        const answer = await post(
          "/api/answer",
          {
            week_id: week.week_id,
            question_id: question.id,
            answer: question.answer,
            duration_ms: 5000,
          },
          cookie,
        );
        expect(answer.status).toBe(200);
      }
      const path = await (await get("/api/learning-path")).json();
      expect(JSON.stringify(path)).toContain("ladder");
      expect(
        (
          await post(
            "/api/ladder/next",
            { pool: "core", mode: "practice" },
            cookie,
          )
        ).status,
      ).toBe(200);
      const teacher = await post("/api/auth/login", {
        role: "teacher",
        password,
      });
      expect(teacher.status).toBe(200);
      expect(
        (
          await fetch(base + "/api/teacher/report?cohort=real", {
            headers: {
              cookie: teacher.headers.get("set-cookie")!.split(";")[0],
            },
          })
        ).status,
      ).toBe(200);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
});
