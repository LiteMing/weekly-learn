import { expect, type APIRequestContext } from "@playwright/test";
import rawWeek from "../../content/demo-week.json" with { type: "json" };
import rawBank from "../../content/ladder-bank.json" with { type: "json" };
import { weekSchema, type Week } from "../../shared/content";
import {
  ladderBankSchema,
  type LadderOverview,
  type LadderTicket,
} from "../../shared/ladder";
import type { WeekResponse } from "../../shared/types";
import { memorySummary, type MemoryResponse } from "../../shared/memory";

export async function finishMemory(request: APIRequestContext) {
  const response = await request.get("/api/memory");
  expect(response.status()).toBe(200);
  let memory = (await response.json()) as MemoryResponse;
  for (const card of memory.cards) {
    if (memorySummary(memory).unlocked) return;
    if (
      memory.progress.some(
        (p) =>
          p.card_id === card.id &&
          (p.passed_at != null || p.status === "known"),
      )
    )
      continue;
    const saved = await request.post("/api/memory/review", {
      data: { week_id: memory.week_id, card_id: card.id, meaning: card.zh },
    });
    expect(saved.status()).toBe(200);
    memory = (await saved.json()) as MemoryResponse;
  }
  expect(memorySummary(memory).unlocked).toBe(true);
}

export async function finishWeek(
  request: APIRequestContext,
  week: Week = weekSchema.parse(rawWeek),
) {
  await finishMemory(request);
  const response = await request.get("/api/week");
  expect(response.status()).toBe(200);
  const current = (await response.json()) as WeekResponse;
  expect(current.week.week_id).toBe(week.week_id);
  for (const question of [...week.stage1_base, ...week.stage2_grammar]) {
    const previous = current.progress.find(
      (p) => p.question_id === question.id,
    );
    if (previous && (previous.correct || previous.attempt_no >= 2)) continue;
    expect(
      (
        await request.post("/api/answer", {
          data: {
            week_id: week.week_id,
            question_id: question.id,
            answer: question.answer,
            duration_ms: 5000,
          },
        })
      ).status(),
    ).toBe(200);
  }
}

export async function finishLadderQuestion(request: APIRequestContext) {
  const overview = (await (
    await request.get("/api/ladder")
  ).json()) as LadderOverview;
  const ticket =
    overview.active_ticket ||
    ((await (
      await request.post("/api/ladder/next", {
        data: { pool: "core", mode: "practice" },
      })
    ).json()) as LadderTicket);
  const question = ladderBankSchema
    .parse(rawBank)
    .questions.find((q) => q.id === ticket.question.id)!;
  if (ticket.mode === "ranked")
    await expect
      .poll(() => Date.now() - ticket.issued_at)
      .toBeGreaterThan(1050);
  expect(
    (
      await request.post("/api/ladder/answer", {
        data: {
          ticket_id: ticket.id,
          answer: question.answer,
        },
      })
    ).status(),
  ).toBe(200);
}
