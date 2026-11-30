import { afterEach } from "vitest";
import { resolve } from "node:path";
import rawWeek from "../../content/u3-consolidation-week.json";
import rawColumn from "../../content/campus-robot-column.json";
import rawPark from "../../content/sentence-park-column.json";
import { SqliteDatabase } from "../../server/sqlite";
import {
  migrate,
  seedProduction,
  importAccounts,
} from "../../server/production";
import { weekSchema } from "../../shared/content";
import { learningColumnSchema } from "../../shared/columns";
import { columnSeedStatements } from "../../scripts/column-seed.mjs";
import { newSession } from "../../server/auth";
import { handleApi } from "../../server/api";
import type { WeekResponse } from "../../shared/types";
import type { PracticeSupport } from "../../shared/practice-support";
export const week = weekSchema.parse(rawWeek),
  column = learningColumnSchema.parse(rawColumn);
const databases: SqliteDatabase[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
export async function fixture(memory = true) {
  const db = new SqliteDatabase(":memory:");
  databases.push(db);
  migrate(db, resolve("migrations"));
  seedProduction(db, resolve("content"));
  db.native
    .prepare("INSERT INTO weeks VALUES(?,?,?)")
    .run(week.week_id, JSON.stringify(week), Date.now());
  db.native
    .prepare("UPDATE settings SET value=? WHERE key='active_week'")
    .run(week.week_id);
  for (const { sql, values } of columnSeedStatements([
    column,
    learningColumnSchema.parse(rawPark),
  ]))
    db.native.prepare(sql).run(...values);
  importAccounts(
    db,
    ["900001", "900002", "900000"].map((id) => ({
      id,
      alias: `体验${id}`,
      salt: "a".repeat(32),
      pin_hash: "b".repeat(64),
    })),
  );
  db.native.exec(
    "UPDATE students SET is_demo=1 WHERE id='900000';INSERT INTO classes(id,name) VALUES('c1','一班'),('c2','二班');UPDATE students SET class_id='c1' WHERE id='900001';UPDATE students SET class_id='c2' WHERE id='900002'",
  );
  const env = { DB: db.asD1(), APP_ENV: "local" },
    origin = "http://localhost:18090";
  const cookies: Record<string, string> = {};
  for (const id of ["900001", "900002", "900000", "teacher"])
    cookies[id] = (
      await newSession(
        new Request(origin),
        env,
        id === "teacher" ? "teacher" : "student",
        id === "teacher" ? null : id,
      )
    ).split(";")[0];
  async function call(path: string, body?: unknown, id = "900001") {
    return handleApi(
      new Request(origin + "/api" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          cookie: cookies[id] || "",
          origin,
          "content-type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  }
  if (memory)
    for (const id of ["900001", "900002", "900000"]) {
      const deck = (await (await call("/memory", undefined, id)).json()) as {
        cards: { id: string }[];
      };
      for (const c of deck.cards.slice(0, week.memory_required_count))
        db.native
          .prepare(
            "INSERT INTO memory_progress(student_id,week_id,card_id,status,reviewed_at,passed_at) VALUES(?,?,?,'known',?,?)",
          )
          .run(id, week.week_id, c.id, Date.now(), Date.now());
    }
  const answer = (i: number, correct = true, id = "900001") => {
    const q = [...week.stage1_base, ...week.stage2_grammar][i];
    const wrong =
      q.type === "choice"
        ? q.options.find((a) => a !== q.answer)!
        : q.type === "cloze"
          ? q.answer.map((a, j) => q.options[j].find((o) => o !== a)!)
          : [...q.answer].reverse();
    return call(
      "/answer",
      {
        week_id: week.week_id,
        question_id: q.id,
        answer: correct ? q.answer : wrong,
        duration_ms: 5000,
      },
      id,
    );
  };
  const state = async (id = "900001") =>
    (await (await call("/week", undefined, id)).json()) as WeekResponse & {
      support: PracticeSupport[];
    };
  const act = (
    taskId: string,
    values: Record<string, unknown>,
    id = "900001",
  ) =>
    call(
      "/practice-support/" + taskId,
      { request_id: crypto.randomUUID(), ...values },
      id,
    );
  return { db, env, call, answer, state, act };
}
