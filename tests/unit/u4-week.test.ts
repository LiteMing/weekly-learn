import { describe, expect, it } from "vitest";
import rawU4 from "../../content/u4-week.json" with { type: "json" };
import rawVocab from "../../content/vocabulary.json" with { type: "json" };
import { weekSchema } from "../../shared/content";
import {
  buildMemoryDeck,
  buildReviewMemoryCards,
  memorySummary,
  pendingMemoryCards,
  vocabularyBankSchema,
  type MemoryResponse,
} from "../../shared/memory";
import { rulesFeedback } from "../../server/grading";

describe("Unit 4 whole-unit week content", () => {
  it("validates 40 guided-support questions (20 choice, 16 cloze, 4 order) covering all 35 U4 cards", () => {
    const week = weekSchema.parse(rawU4);
    const bank = vocabularyBankSchema.parse(rawVocab);
    expect(week.week_id).toBe("2026-G7-U4-all-r1");
    expect(week.learning_support).toBe(true);
    expect(week.stage1_base).toHaveLength(20);
    expect(week.stage2_grammar).toHaveLength(20);
    expect(week.stage1_base.every((q) => q.type === "choice")).toBe(true);

    const clozes = week.stage2_grammar.filter((q) => q.type === "cloze");
    const orders = week.stage2_grammar.filter((q) => q.type === "order");
    expect(clozes).toHaveLength(16);
    expect(orders).toHaveLength(4);
    for (const q of orders) {
      expect(q.tokens).not.toEqual(q.answer);
    }

    const cardIds = new Set(bank.cards.map((c) => c.id));
    const usedU4Cards = new Set<string>();
    for (const q of [...week.stage1_base, ...week.stage2_grammar]) {
      expect(q.support).toBeDefined();
      for (const wordId of q.support!.word_ids) {
        expect(cardIds.has(wordId)).toBe(true);
        if (wordId.startsWith("u4-")) usedU4Cards.add(wordId);
      }
    }
    const u4Cards = bank.cards.filter((c) => c.unit === "U4");
    expect(u4Cards).toHaveLength(35);
    expect(usedU4Cards.size).toBe(u4Cards.length);
  });

  it("requires 20 U4 cards to unlock and enables prior-unit review afterwards", () => {
    const week = weekSchema.parse(rawU4);
    const bank = vocabularyBankSchema.parse(rawVocab);
    const deck = buildMemoryDeck(week, bank);
    const reviewCards = buildReviewMemoryCards(week, bank, deck.cards);

    expect(deck.units).toEqual(["U4"]);
    expect(deck.cards).toHaveLength(35);
    expect(week.memory_required_count).toBe(20);
    expect(reviewCards.length).toBeGreaterThan(100);
    expect(reviewCards[0]?.unit).toBe("U3");
    expect(
      reviewCards.every((c) =>
        ["SU1", "SU2", "SU3", "U1", "U2", "U3"].includes(c.unit),
      ),
    ).toBe(true);

    // Passing 19 U4 cards + prior-unit review cards must NOT bypass the 20-card U4 gate.
    const lockedWithReview: MemoryResponse = {
      ...deck,
      review_cards: reviewCards,
      required_count: week.memory_required_count,
      progress: [
        ...deck.cards.slice(0, 19).map((c) => ({
          card_id: c.id,
          status: "known" as const,
          reviewed_at: 1000,
          passed_at: 1000,
        })),
        ...reviewCards.slice(0, 10).map((c) => ({
          card_id: c.id,
          status: "known" as const,
          reviewed_at: 1000,
          passed_at: 1000,
        })),
      ],
    };
    const lockedSummary = memorySummary(lockedWithReview);
    expect(lockedSummary.required).toBe(20);
    expect(lockedSummary.passed).toBe(19);
    expect(lockedSummary.unlocked).toBe(false);
    // Even if scope="review" is requested while locked, only U4 cards are served.
    expect(pendingMemoryCards(lockedWithReview, "review")[0]?.unit).toBe("U4");

    // Passing 20 U4 cards unlocks practice and unlocks prior-unit review mode.
    const unlocked20: MemoryResponse = {
      ...deck,
      review_cards: reviewCards,
      required_count: week.memory_required_count,
      progress: deck.cards.slice(0, 20).map((c) => ({
        card_id: c.id,
        status: "known" as const,
        reviewed_at: 1000,
        passed_at: 1000,
      })),
    };
    expect(memorySummary(unlocked20).unlocked).toBe(true);
    expect(pendingMemoryCards(unlocked20, "auto")[0]?.unit).toBe("U4");
    expect(pendingMemoryCards(unlocked20, "review")[0]?.unit).toBe("U3");

    // Finishing all 35 U4 cards seamlessly flows into prior-unit review in auto mode.
    const allU4Done: MemoryResponse = {
      ...deck,
      review_cards: reviewCards,
      required_count: week.memory_required_count,
      progress: deck.cards.map((c) => ({
        card_id: c.id,
        status: "known" as const,
        reviewed_at: 1000,
        passed_at: 1000,
      })),
    };
    expect(pendingMemoryCards(allU4Done, "auto")[0]?.unit).toBe("U3");

    // Per-student raised threshold (e.g. 35 U4 cards + 5 U3 review cards) works cleanly.
    const raisedIds = [
      ...deck.cards.map((c) => c.id),
      ...reviewCards.slice(0, 5).map((c) => c.id),
    ];
    const raisedStudent: MemoryResponse = {
      ...allU4Done,
      requirement: { label: "强化巩固词表", card_ids: raisedIds },
    };
    const raisedSummary = memorySummary(raisedStudent);
    expect(raisedSummary.required).toBe(40);
    expect(raisedSummary.passed).toBe(35);
    expect(raisedSummary.unlocked).toBe(false);
    expect(pendingMemoryCards(raisedStudent, "auto")[0]?.id).toBe(
      reviewCards[0]?.id,
    );
  });

  it("evaluates Stage 3 writing with Unit 4 target phrases and keywords", () => {
    const week = weekSchema.parse(rawU4);
    const feedback = rulesFeedback(
      "My favourite subject is biology because it is useful. I like history too, and I am good at working out problems. Music is exciting, but maths is hard.",
      week,
    );
    expect(feedback.is_valid).toBe(true);
    expect(feedback.score_stars).toBe(3);
  });
});
