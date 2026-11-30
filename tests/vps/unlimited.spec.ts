import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import rawBank from "../../content/ladder-bank.json" with { type: "json" };
import {
  ladderBankSchema,
  type LadderOverview,
  type LadderTicket,
} from "../../shared/ladder";

test("production adapter keeps scoring beyond twenty attempts and cycles reduced repeat rewards", async ({
  page,
}) => {
  test.skip(Boolean(process.env.VPS_BASE_URL), "disposable local fixture only");
  const request = page.request;
  expect((await request.post("/api/auth/demo", { data: {} })).status()).toBe(
    200,
  );
  const baseBefore = await (await request.get("/api/week")).json();
  const room = randomUUID();
  expect(
    (
      await request.post("/api/auth/whiteboard", {
        data: { room_token: room },
      })
    ).status(),
  ).toBe(200);
  const headers = { "x-whiteboard-panel": `${room}:1` };
  const overview = async () =>
    (await (
      await request.get("/api/ladder", { headers })
    ).json()) as LadderOverview;
  const bank = ladderBankSchema.parse(rawBank);
  const count = bank.questions.filter((q) => q.pool === "core").length;
  const seen = new Set<string>();
  for (let i = 0; i < count + 2; i++) {
    const response = await request.post("/api/ladder/next", {
      headers,
      data: { pool: "core", mode: "practice" },
    });
    expect(response.status()).toBe(200);
    const ticket = (await response.json()) as LadderTicket;
    expect(ticket.mode).toBe("ranked");
    expect(ticket.repeat_question).toBe(i >= count);
    expect(ticket.base_score).toBe(i >= count ? 5 : 10);
    seen.add(ticket.question.id);
    expect(
      (
        await request.post("/api/ladder/abandon", {
          headers,
          data: { ticket_id: ticket.id },
        })
      ).status(),
    ).toBe(200);
  }
  expect(seen.size).toBe(count);
  expect((await overview()).daily_used).toBeGreaterThan(20);
  expect((await overview()).daily_limit).toBeNull();
  for (const score of [5, 6]) {
    const ticket = (await (
      await request.post("/api/ladder/next", {
        headers,
        data: { pool: "core" },
      })
    ).json()) as LadderTicket;
    expect(ticket).toMatchObject({
      mode: "ranked",
      repeat_question: true,
      base_score: 5,
      potential_score: score,
    });
    const question = bank.questions.find((q) => q.id === ticket.question.id)!;
    expect(question.prompt).toBe(ticket.question.prompt);
    await page.waitForTimeout(1100);
    const data = { ticket_id: ticket.id, answer: question.answer };
    const responses = await Promise.all([
      request.post("/api/ladder/answer", { headers, data }),
      request.post("/api/ladder/answer", { headers, data }),
    ]);
    const answers = await Promise.all(responses.map((r) => r.json()));
    expect(responses.map((r) => r.status())).toEqual([200, 200]);
    expect(answers.map((a) => a.replayed).sort()).toEqual([false, true]);
    for (const answer of answers)
      expect(answer).toMatchObject({
        score,
        base_score: 5,
        repeat_question: true,
      });
  }
  expect((await overview()).me!.rating).toBe(11);
  expect((await overview()).combo.ranked.current).toBe(2);
  expect(await (await request.get("/api/week")).json()).toEqual(baseBefore);
  await request.post("/api/auth/logout", { data: {} });
});
