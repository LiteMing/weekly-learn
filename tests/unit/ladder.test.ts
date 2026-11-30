import { describe, expect, it } from "vitest";
import raw from "../../content/ladder-bank.json";
import {
  chinaCalendar,
  ladderBankSchema,
  ladderQuestionSchema,
  publicLadderQuestion,
  rankProgress,
  rankReward,
  tierReward,
} from "../../shared/ladder";
import { answersEqual, validAnswer } from "../../shared/answers";

describe("ladder content", () => {
  it("provides three explicit demo pools including Starter–U2 revision", () => {
    const bank = ladderBankSchema.parse(raw);
    expect(bank.source_status).toBe("demo");
    for (const [pool, count] of Object.entries({
      core: 68,
      preview: 12,
      extension: 26,
    }))
      expect(bank.questions.filter((q) => q.pool === pool)).toHaveLength(count);
    for (const q of bank.questions) {
      expect(publicLadderQuestion(q)).not.toHaveProperty("answer");
      expect(publicLadderQuestion(q)).not.toHaveProperty("explanation");
    }
  });
  it("rejects duplicate question IDs, invalid answers and missing pools", () => {
    const duplicate = structuredClone(raw);
    duplicate.questions[1].id = duplicate.questions[0].id;
    expect(ladderBankSchema.safeParse(duplicate).success).toBe(false);
    const invalid = structuredClone(raw);
    invalid.questions[0].answer = "not an option";
    expect(ladderBankSchema.safeParse(invalid).success).toBe(false);
    expect(
      ladderBankSchema.safeParse({
        ...raw,
        questions: raw.questions.filter((q) => q.pool !== "preview"),
      }).success,
    ).toBe(false);
  });
  it("keeps legacy choice snapshots readable and moves ordering into extension only", () => {
    const bank = ladderBankSchema.parse(raw);
    const orders = bank.questions.filter((q) => q.type === "order");
    expect(orders).toHaveLength(9);
    expect(orders.every((q) => q.pool === "extension")).toBe(true);
    const choice = bank.questions.find((q) => q.type === "choice")!;
    expect(
      ladderQuestionSchema.safeParse({ ...choice, type: undefined }).success,
    ).toBe(true);
    expect(
      ladderQuestionSchema.safeParse({ ...orders[0], pool: "core" }).success,
    ).toBe(false);
    const q = orders[0];
    expect(validAnswer(q, q.answer)).toBe(true);
    expect(validAnswer(q, q.answer.slice(1))).toBe(false);
    expect(answersEqual(q.answer, [...q.answer].reverse())).toBe(false);
    expect(
      ladderQuestionSchema.safeParse({ ...q, tokens: q.tokens.slice(1) })
        .success,
    ).toBe(false);
  });
});
describe("ranking shortcut", () => {
  it("shows the exact gap required to share the next higher rank", () => {
    expect(rankProgress(20, [50, 30, 30, 10])).toMatchObject({
      rank: 4,
      tied: false,
      points_to_advance: 10,
      points_to_overtake: 11,
      target_rank: 2,
    });
  });
  it("handles existing ties and projects this question accurately", () => {
    expect(rankProgress(20, [30, 20], 10)).toMatchObject({
      rank: 2,
      tied: true,
      points_to_advance: 10,
      target_rank: 1,
      next_question_rank: 1,
      next_question_tied: true,
    });
    expect(rankProgress(20, [30, 20], 15)).toMatchObject({
      next_question_rank: 1,
      next_question_tied: false,
    });
  });
  it("supports ranks outside the top twenty without using the truncated board", () => {
    const result = rankProgress(
      10,
      Array.from({ length: 25 }, (_, i) => 20 + i),
    );
    expect(result.rank).toBe(26);
    expect(result.points_to_advance).toBe(10);
    expect(result.target_rank).toBe(25);
  });
  it("does not invent a higher rank for leaders", () => {
    expect(rankProgress(50, [50, 20])).toMatchObject({
      rank: 1,
      tied: true,
      points_to_advance: null,
      target_rank: null,
    });
    expect(rankProgress(50, [20])).toMatchObject({ rank: 1, tied: false });
  });
  it("keeps zero-score members unranked and distinguishes free practice", () => {
    expect(rankProgress(0, [30, 0], 10)).toMatchObject({
      rank: 0,
      points_to_advance: null,
      next_question_rank: 2,
    });
    expect(rankProgress(20, [30], 0).next_question_rank).toBeNull();
  });
});
describe("weekly reward rules", () => {
  it("uses Monday midnight in China for weekly boundaries", () => {
    const before = chinaCalendar(Date.parse("2026-11-15T15:59:59Z"));
    const after = chinaCalendar(Date.parse("2026-11-15T16:00:00Z"));
    expect(before.seasonId).toBe("2026-11-09");
    expect(after.seasonId).toBe("2026-11-16");
    expect(before.end).toBe(after.start);
    expect(after.end - after.start).toBe(7 * 86400000);
  });
  it("awards star coins by ladder tier and none for zero rating", () => {
    expect(
      [0, -10, 1, 199, 200, 499, 500, 999, 1000, 1999, 2000, 3200].map(
        tierReward,
      ),
    ).toEqual([0, 0, 20, 20, 40, 40, 60, 60, 80, 80, 120, 120]);
    expect([1, 2, 3, 4, 10, 11, 100].map(rankReward)).toEqual([
      100, 80, 60, 40, 40, 20, 20,
    ]);
  });
});
