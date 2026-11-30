import { afterEach, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import rawWeek from "../../content/demo-week.json";
import rawBank from "../../content/ladder-bank.json";
import rawColumns from "../../content/learning-columns.json";
import { SqliteDatabase } from "../../server/sqlite";
import {
  importAccounts,
  migrate,
  seedProduction,
} from "../../server/production";
import { newSession } from "../../server/auth";
import { handleApi } from "../../server/api";
import type { LadderTicket, LadderOverview } from "../../shared/ladder";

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
    ["900000", "991950"].map((id) => ({
      id,
      alias: "白板测试",
      salt: "a".repeat(32),
      pin_hash: "b".repeat(64),
    })),
  );
  db.native.exec("UPDATE students SET is_demo=1 WHERE id='900000'");
  const env = { DB: db.asD1(), APP_ENV: "local" };
  const origin = "http://127.0.0.1:5175";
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
  const demo = await cookie("900000"),
    real = await cookie("991950"),
    teacher = await cookie("teacher");
  const room = crypto.randomUUID();
  function call(
    path: string,
    body?: unknown,
    slot?: number,
    token = demo,
    roomToken = room,
    method?: string,
  ) {
    return handleApi(
      new Request(origin + "/api" + path, {
        method: method || (body === undefined ? "GET" : "POST"),
        headers: {
          origin,
          cookie: token,
          "content-type": "application/json",
          ...(slot === undefined
            ? {}
            : { "x-whiteboard-panel": `${roomToken}:${slot}` }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  }
  const open = (value = room, token = demo) =>
    call("/auth/whiteboard", { room_token: value }, undefined, token);
  return { db, call, open, cookie, room, demo, real, teacher };
}

describe("independent classroom whiteboards", () => {
  it("recovers a full legacy session and coalesces simultaneous fresh opens", async () => {
    const { open, call, db, cookie, demo } = await fixture();
    for (let i = 0; i < 3; i++)
      expect((await open(crypto.randomUUID())).status).toBe(200);
    expect((await open(crypto.randomUUID())).status).toBe(429);
    for (const session of [demo, await cookie("900000")]) {
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          call(
            "/auth/whiteboard",
            { resume: true, room_token: crypto.randomUUID() },
            undefined,
            session,
          ),
        ),
      );
      const tokens = new Set<ReturnType<typeof crypto.randomUUID>>();
      for (const r of results) {
        expect(r.status).toBe(200);
        tokens.add(
          (
            (await r.json()) as {
              room_token: ReturnType<typeof crypto.randomUUID>;
            }
          ).room_token,
        );
      }
      expect(tokens.size).toBe(1);
      expect(
        (await call("/week", undefined, 1, session, [...tokens][0])).status,
      ).toBe(200);
    }
    expect(
      db.native.prepare("select count(*) n from whiteboard_rooms").get()?.n,
    ).toBe(4);
  });
  it("requires the flagged demonstration account, binds rooms to its login session and enforces three panels", async () => {
    const { db, call, open, cookie, room, real, teacher } = await fixture();
    expect((await open(room, "")).status).toBe(401);
    expect((await open(room, real)).status).toBe(403);
    expect((await open(room, teacher)).status).toBe(403);
    expect((await open()).status).toBe(200);
    expect((await open()).status).toBe(200);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM whiteboard_panels").get()?.n,
    ).toBe(3);
    expect(db.native.prepare("SELECT COUNT(*) n FROM students").get()?.n).toBe(
      5,
    );
    expect((await call("/week", undefined, 4)).status).toBe(403);
    expect((await call("/week", undefined, 0)).status).toBe(403);
    expect((await call("/week", undefined, 1, real)).status).toBe(403);
    const otherDemo = await cookie("900000");
    expect((await call("/week", undefined, 1, otherDemo)).status).toBe(410);
    expect((await open(room, otherDemo)).status).toBe(409);
    for (const path of [
      "/auth/login",
      "/auth/logout",
      "/auth/demo",
      "/auth/whiteboard/reset",
      "/teacher/roster",
    ])
      expect((await call(path, {}, 1)).status, path).toBe(403);
    expect((await call("/teacher/report", undefined, 1)).status).toBe(403);
    db.native.exec("UPDATE students SET is_demo=0 WHERE id='900000'");
    expect((await call("/week", undefined, 1)).status).toBe(403);
  });

  it("lets all three answer the same question concurrently and keeps memory and ordinary demo progress separate", async () => {
    const { db, call, open } = await fixture();
    await open();
    const question = rawWeek.stage1_base[0];
    const original = await (await call("/week")).json();
    for (const slot of [1, 2, 3]) {
      const week = (await (await call("/week", undefined, slot)).json()) as {
        progress: unknown[];
        preview_access: boolean;
      };
      expect(week.progress).toEqual([]);
      expect(week.preview_access).toBe(true);
    }
    const answer = {
      week_id: rawWeek.week_id,
      question_id: question.id,
      answer: question.answer,
      duration_ms: 5000,
    };
    const responses = await Promise.all(
      [1, 2, 3].map((slot) => call("/answer", answer, slot)),
    );
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    for (const slot of [1, 2, 3])
      expect(await responses[slot - 1].json()).toMatchObject({ correct: true });
    const cards = (await (await call("/memory", undefined, 1)).json()) as {
      cards: { id: string; zh:string }[];
      week_id: string;
    };
    expect(
      (
        await call(
          "/memory/review",
          {
            week_id: cards.week_id,
            card_id: cards.cards[0].id,
            meaning: cards.cards[0].zh,
          },
          1,
        )
      ).status,
    ).toBe(200);
    const first = (await (await call("/week", undefined, 1)).json()) as {
      memory: { known: number };
    };
    const second = (await (await call("/week", undefined, 2)).json()) as {
      memory: { known: number };
    };
    expect(first.memory.known).toBe(1);
    expect(second.memory.known).toBe(0);
    expect(await (await call("/week")).json()).toEqual(original);
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM attempts WHERE student_id='900000'")
        .get()?.n,
    ).toBe(0);
  });

  it("isolates ladder tickets and scores in the room and leaves normal reports and seasons unchanged", async () => {
    const { db, call, open } = await fixture();
    const ordinary = (await (await call("/ladder")).json()) as LadderOverview;
    const report = await (await call("/teacher/report")).json();
    const classes = await (await call("/teacher/classes")).json();
    await open();
    const tickets: LadderTicket[] = [];
    for (const slot of [1, 2, 3]) {
      const next = await call(
        "/ladder/next",
        { pool: "core", mode: "ranked" },
        slot,
      );
      expect(next.status).toBe(200);
      tickets.push((await next.json()) as LadderTicket);
    }
    expect(new Set(tickets.map((t) => t.id)).size).toBe(3);
    expect(
      (
        await call(
          "/ladder/answer",
          { ticket_id: tickets[0].id, answer: "is" },
          2,
        )
      ).status,
    ).toBe(404);
    const question = rawBank.questions.find(
      (q) => q.id === tickets[0].question.id,
    )!;
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2000);
    expect(
      (
        await call(
          "/ladder/answer",
          { ticket_id: tickets[0].id, answer: question.answer },
          1,
        )
      ).status,
    ).toBe(200);
    const first = (await (
      await call("/ladder", undefined, 1)
    ).json()) as LadderOverview;
    const second = (await (
      await call("/ladder", undefined, 2)
    ).json()) as LadderOverview;
    expect(first.me?.rating).toBe(10);
    expect(second.me?.rating).toBe(0);
    expect(first.participants).toBe(3);
    expect(first.season.id).toMatch(/^whiteboard-/);
    expect(first.leaderboard.map((r) => r.alias)).toEqual(
      expect.arrayContaining(["1号同学", "2号同学", "3号同学"]),
    );
    expect(
      ((await (await call("/ladder")).json()) as LadderOverview).season.id,
    ).toBe(ordinary.season.id);
    expect(
      ((await (await call("/ladder")).json()) as LadderOverview).me?.rating,
    ).toBe(0);
    expect(await (await call("/teacher/report")).json()).toEqual(report);
    expect(await (await call("/teacher/classes")).json()).toEqual(classes);
    expect(
      (
        (await (await call("/teacher/ladder/summary")).json()) as {
          overview: LadderOverview;
        }
      ).overview.season.id,
    ).toBe(ordinary.season.id);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM ladder_rewards").get()?.n,
    ).toBe(0);
  });

  it("resumes different columns independently and resets only the selected panel", async () => {
    const { db, call, open, room } = await fixture();
    await open();
    for (const [slot, column] of rawColumns.entries()) {
      const lesson = column.lessons[0],
        step = lesson.steps[0];
      expect(
        (
          await call(
            `/columns/${column.id}/lessons/${lesson.id}/visit`,
            { version: lesson.version, step_id: step.id },
            slot + 1,
          )
        ).status,
      ).toBe(200);
    }
    const a = (await (await call("/columns", undefined, 1)).json()) as {
      columns: { id: string; resume: unknown }[];
    };
    const b = (await (await call("/columns", undefined, 2)).json()) as {
      columns: { id: string; resume: unknown }[];
    };
    expect(a.columns[0].resume).toBeTruthy();
    expect(a.columns[1].resume).toBeNull();
    expect(b.columns[0].resume).toBeNull();
    expect(b.columns[1].resume).toBeTruthy();
    const secondId = db.native
      .prepare("SELECT student_id FROM whiteboard_panels WHERE slot=2")
      .get()?.student_id;
    const secondBefore = db.native
      .prepare("SELECT * FROM column_step_progress WHERE student_id=?")
      .all(secondId!);
    const firstId = db.native
      .prepare("SELECT student_id FROM whiteboard_panels WHERE slot=1")
      .get()?.student_id;
    expect(
      (await call("/auth/whiteboard/reset", { room_token: room, slot: 1 }))
        .status,
    ).toBe(200);
    expect(
      db.native.prepare("SELECT * FROM students WHERE id=?").get(firstId!),
    ).toBeUndefined();
    expect(
      db.native
        .prepare("SELECT * FROM column_step_progress WHERE student_id=?")
        .all(secondId!),
    ).toEqual(secondBefore);
    expect(
      ((await (await call("/columns", undefined, 1)).json()) as typeof a)
        .columns[0].resume,
    ).toBeNull();
    expect(db.native.prepare("SELECT COUNT(*) n FROM students").get()?.n).toBe(
      5,
    );
    expect(
      (await call("/auth/whiteboard/reset", { room_token: room, slot: 4 }))
        .status,
    ).toBe(400);
    expect(
      (await call("/auth/whiteboard/reset", { room_token: room, slot: 2 }, 1))
        .status,
    ).toBe(403);
  });

  it("expires and cleans only temporary classroom records without altering original accounts", async () => {
    const { db, call, open } = await fixture();
    const students = db.native
      .prepare("SELECT * FROM students ORDER BY id")
      .all();
    await open();
    await call("/ladder/next", { pool: "core", mode: "practice" }, 1);
    const q = rawWeek.stage1_base[0];
    await call(
      "/answer",
      {
        week_id: rawWeek.week_id,
        question_id: q.id,
        answer: q.answer,
        duration_ms: 5000,
      },
      1,
    );
    db.native.exec("UPDATE whiteboard_rooms SET expires_at=0");
    expect((await call("/week", undefined, 1)).status).toBe(410);
    const next = crypto.randomUUID();
    expect((await open(next)).status).toBe(200);
    expect(
      db.native
        .prepare(
          "SELECT * FROM students WHERE id NOT LIKE 'whiteboard:%' ORDER BY id",
        )
        .all(),
    ).toEqual(students);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM whiteboard_rooms").get()?.n,
    ).toBe(1);
    expect(db.native.prepare("SELECT COUNT(*) n FROM students").get()?.n).toBe(
      5,
    );
    for (const table of [
      "attempts",
      "ladder_tickets",
      "ladder_entries",
      "ladder_seasons",
    ])
      expect(
        db.native.prepare(`SELECT COUNT(*) n FROM ${table}`).get()?.n,
        table,
      ).toBe(0);
    expect(db.native.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
