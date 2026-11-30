import { afterEach, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import rawWeek from "../../content/demo-week.json";
import { newSession } from "../../server/auth";
import { handleApi } from "../../server/api";
import { runOneSimilarQuestionJob } from "../../server/similar-practice";
import {
  migrate,
  seedProduction,
  importAccounts,
} from "../../server/production";
import { SqliteDatabase } from "../../server/sqlite";
import type { Env } from "../../server/env";
import type { Week } from "../../shared/content";

const databases: SqliteDatabase[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  vi.unstubAllGlobals();
});

async function fixture(ai = true) {
  const db = new SqliteDatabase(":memory:");
  databases.push(db);
  migrate(db, resolve("migrations"));
  seedProduction(db, resolve("content"));
  importAccounts(
    db,
    ["900001", "900002"].map((id) => ({
      id,
      alias: "合成练习",
      salt: id.padEnd(32, "a").slice(0, 32),
      pin_hash: "b".repeat(64),
    })),
  );
  db.native.exec("UPDATE students SET is_demo=1");
  const env: Env = {
    DB: db.asD1(),
    APP_ENV: "local",
    ...(ai
      ? {
          AI_API_KEY: "test-only-key",
          AI_BASE_URL: "https://model.invalid/v1",
          AI_MODEL: "test-model",
        }
      : {}),
  };
  const origin = "http://127.0.0.1:8789";
  const cookies = Object.fromEntries(
    await Promise.all(
      ["900001", "900002"].map(async (id) => [
        id,
        (await newSession(new Request(origin), env, "student", id)).split(
          ";",
        )[0],
      ]),
    ),
  ) as Record<string, string>;
  const call = (
    path: string,
    body: unknown,
    id = "900001",
    context?: { waitUntil(task: Promise<unknown>): void },
  ) =>
    handleApi(
      new Request(origin + "/api" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          origin,
          cookie: cookies[id],
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
      context,
    );
  const week = rawWeek as Week;
  return { db, env, call, week };
}

const sibling = {
  question: {
    id: "model-id-is-overridden",
    type: "choice",
    tag: "model-tag-is-overridden",
    prompt: "The library is ______ the gym.",
    options: ["next to", "on", "under"],
    answer: "next to",
    scaffold_hint: "先看图书馆和体育馆是不是挨在一起。",
    explanation: "next to 表示“挨着”。",
    source_note: "model-source-is-overridden",
  },
};

describe("shared AI-generated similar practice", () => {
  it("queues once on a first wrong answer, generates asynchronously, shares the question, and keeps it out of stars and homework", async () => {
    const { db, call, week } = await fixture();
    const model = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(sibling) } }],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", model);
    const waiting: Promise<unknown>[] = [];
    const context = {
      waitUntil: (task: Promise<unknown>) => waiting.push(task),
    };
    const source = week.stage1_base.find(
      (question) => question.type === "choice",
    )!;
    const wrong =
      source.type === "choice"
        ? source.options.find((option) => option !== source.answer)!
        : "";
    const response = await call(
      "/answer?incremental=1",
      {
        week_id: week.week_id,
        question_id: source.id,
        answer: wrong,
        duration_ms: 5000,
        client_request_id: crypto.randomUUID(),
      },
      "900001",
      context,
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { correct: boolean }).correct).toBe(
      false,
    );
    expect(waiting).toHaveLength(1);
    await Promise.all(waiting);
    expect(model).toHaveBeenCalledTimes(1);
    const [, init] = model.mock.calls[0];
    const sent = JSON.stringify(JSON.parse(init.body as string));
    expect(sent).not.toContain("900001");
    expect(sent).toContain(source.tag);

    const available = await call("/similar-practice", undefined, "900001");
    expect(await available.json()).toMatchObject({
      ai_enabled: true,
      available: 1,
      queued: 0,
      working: 0,
    });
    const shared = await call("/similar-practice/next", undefined, "900002");
    expect(shared.status).toBe(200);
    const queue = (await shared.json()) as {
      next: {
        question: {
          id: string;
          type: string;
          tag: string;
          prompt: string;
          source_note: string;
          answer?: unknown;
          explanation?: unknown;
        };
      };
    };
    expect(queue.next.question).toMatchObject({
      id: expect.stringMatching(/^sq_/),
      type: source.type,
      tag: source.tag,
      prompt: sibling.question.prompt,
      source_note: "错点加练 · AI 生成",
    });
    expect(queue.next.question).not.toHaveProperty("answer");
    expect(queue.next.question).not.toHaveProperty("explanation");

    const requestId = crypto.randomUUID();
    const submit = () =>
      call(
        "/similar-practice/answer?incremental=1",
        {
          question_id: queue.next.question.id,
          answer: sibling.question.answer,
          duration_ms: 4200,
          client_request_id: requestId,
        },
        "900002",
      );
    expect((await submit()).status).toBe(200);
    expect((await submit()).status).toBe(200);
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM similar_practice_attempts")
        .get()?.n,
    ).toBe(1);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM student_wallet_entries").get()
        ?.n,
    ).toBe(0);
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM attempts WHERE question_id=?")
        .get(source.id)?.n,
    ).toBe(1);

    const duplicateMistake = await call(
      "/answer?incremental=1",
      {
        week_id: week.week_id,
        question_id: source.id,
        answer: wrong,
        duration_ms: 5000,
        client_request_id: crypto.randomUUID(),
      },
      "900002",
      context,
    );
    expect(duplicateMistake.status).toBe(200);
    await Promise.all(waiting.slice(1));
    expect(model).toHaveBeenCalledTimes(1);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM similar_question_jobs").get()
        ?.n,
    ).toBe(1);
  });

  it("keeps queued errors available for later configuration without adding a question", async () => {
    const { db, call, week } = await fixture(false);
    const source = week.stage1_base.find(
      (question) => question.type === "choice",
    )!;
    const wrong =
      source.type === "choice"
        ? source.options.find((option) => option !== source.answer)!
        : "";
    const response = await call("/answer?incremental=1", {
      week_id: week.week_id,
      question_id: source.id,
      answer: wrong,
      duration_ms: 5000,
      client_request_id: crypto.randomUUID(),
    });
    expect(response.status).toBe(200);
    expect(
      await (await call("/similar-practice", undefined)).json(),
    ).toMatchObject({
      ai_enabled: false,
      available: 0,
      queued: 1,
    });
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM similar_questions").get()?.n,
    ).toBe(0);
  });

  it("retries invalid model output in the background and then marks the job failed", async () => {
    const { db, call, env, week } = await fixture();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      question: { ...sibling.question, type: "order" },
                    }),
                  },
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    const source = week.stage1_base.find(
      (question) => question.type === "choice",
    )!;
    const wrong =
      source.type === "choice"
        ? source.options.find((option) => option !== source.answer)!
        : "";
    await call("/answer?incremental=1", {
      week_id: week.week_id,
      question_id: source.id,
      answer: wrong,
      duration_ms: 5000,
      client_request_id: crypto.randomUUID(),
    });
    const job = () =>
      db.native
        .prepare("SELECT status,attempts FROM similar_question_jobs")
        .get() as { status: string; attempts: number };
    const firstNow = Date.now() + 1000;
    await runOneSimilarQuestionJob(env, firstNow);
    expect(job()).toMatchObject({ status: "queued", attempts: 1 });
    await runOneSimilarQuestionJob(env, firstNow + 16000);
    expect(job()).toMatchObject({ status: "queued", attempts: 2 });
    await runOneSimilarQuestionJob(env, firstNow + 47000);
    expect(job()).toMatchObject({ status: "failed", attempts: 3 });
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM similar_questions").get()?.n,
    ).toBe(0);
  });
});
