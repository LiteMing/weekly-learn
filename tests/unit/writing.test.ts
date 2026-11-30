import { afterEach, describe, expect, it, vi } from "vitest";
import raw from "../../content/demo-week.json";
import { handleApi } from "../../server/api";
import type { Env } from "../../server/env";
import bank from "../../content/vocabulary.json";
import { buildMemoryDeck, vocabularyBankSchema } from "../../shared/memory";
import { weekSchema } from "../../shared/content";

const memory = buildMemoryDeck(
  weekSchema.parse(raw),
  vocabularyBankSchema.parse(bank),
);

const text =
  "There is a gym next to the library. There are books on the desk. The art building is across from the gym.";
const modelFeedback = {
  is_valid: true,
  score_stars: 3,
  praise: "用上了 There is 和 next to。",
  correction: "请再读一遍句子。",
  upgrade_tip: "保持句首大写和句末标点。",
};

function fixture(ai = false, calls = 0) {
  const state = { calls, queries: [] as string[], writings: [] as unknown[][] };
  const db = {
    prepare(sql: string) {
      state.queries.push(sql);
      let values: unknown[] = [];
      const statement = {
        bind(...bound: unknown[]) {
          values = bound;
          return statement;
        },
        async first() {
          if (sql.includes("FROM sessions"))
            return {
              role: "student",
              student_id: "01",
              token_hash: "test-session",
            };
          if (sql.includes("FROM weeks"))
            return { content: JSON.stringify(raw) };
          if (sql.includes("FROM memory_decks"))
            return { content: JSON.stringify(memory) };
          if (sql.includes("FROM student_memory_requirements")) return null;
          if (sql.includes("FROM students")) return { is_demo: 0 };
          if (sql.startsWith("INSERT INTO ai_usage")) {
            if (state.calls >= 3) return null;
            return { calls: ++state.calls };
          }
          throw new Error(`Unexpected first query: ${sql}`);
        },
        async all() {
          if (sql.includes("FROM memory_progress"))
            return {
              results: memory.cards.slice(0, 10).map((c) => ({
                card_id: c.id,
                status: "known",
                reviewed_at: 1,
                passed_at: 1,
              })),
            };
          if (!sql.includes("FROM attempts"))
            throw new Error(`Unexpected all query: ${sql}`);
          return {
            results: [...raw.stage1_base, ...raw.stage2_grammar].map((q) => ({
              question_id: q.id,
              answer: JSON.stringify(q.answer),
              correct: 1,
              attempt_no: 1,
              retry_after: 0,
            })),
          };
        },
        async run() {
          if (sql.startsWith("INSERT INTO writings"))
            state.writings.push(values);
          else if (sql.startsWith("UPDATE ai_usage"))
            state.calls = Math.max(0, state.calls - 1);
          else throw new Error(`Unexpected run query: ${sql}`);
          return { success: true };
        },
      };
      return statement;
    },
  };
  const env: Env = {
    APP_ENV: "local",
    DB: db as unknown as D1Database,
    ...(ai
      ? {
          AI_API_KEY: "test-only-key",
          AI_BASE_URL: "https://model.invalid/v1",
          AI_MODEL: "test-model",
        }
      : {}),
  };
  return { env, state };
}

function check(env: Env, consent?: boolean) {
  return handleApi(
    new Request("http://127.0.0.1:8789/api/ai-grade", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `wl_session=${"a".repeat(64)}`,
      },
      body: JSON.stringify({ week_id: raw.week_id, text, consent }),
    }),
    env,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("writing feedback quotas", () => {
  it("allows repeated rule checks even with an exhausted legacy usage row and never calls AI", async () => {
    const { env, state } = fixture(false, 3);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (let i = 0; i < 6; i++) {
      const response = await check(env);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        mode: "rules",
        remaining: null,
      });
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(state.calls).toBe(3);
    expect(state.queries.some((sql) => sql.includes("ai_usage"))).toBe(false);
    expect(state.writings).toHaveLength(6);
    expect(state.writings.every((row) => row[4] === "rules")).toBe(true);
  });

  it("limits actual AI feedback to three successful calls", async () => {
    const { env, state } = fixture(true);
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(modelFeedback) } }],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetch);
    for (let i = 0; i < 3; i++) {
      const response = await check(env, true);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        mode: "ai",
        remaining: 2 - i,
      });
    }
    const response = await check(env, true);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("3 次 AI 建议"),
    });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(state.calls).toBe(3);
    expect(state.writings).toHaveLength(3);
  });

  it("refunds the reserved AI call when a provider fails and returns rule feedback", async () => {
    const { env, state } = fixture(true, 2);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("unavailable", { status: 503 })),
    );
    const response = await check(env, true);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      mode: "rules",
      remaining: 1,
    });
    expect(state.calls).toBe(2);
    expect(state.writings).toHaveLength(1);
    expect(state.writings[0][4]).toBe("rules");
  });

  it("requires consent before reserving a quota slot or calling AI", async () => {
    const { env, state } = fixture(true);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const response = await check(env);
    expect(response.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
    expect(state.queries.some((sql) => sql.includes("ai_usage"))).toBe(false);
    expect(state.writings).toHaveLength(0);
  });
});
