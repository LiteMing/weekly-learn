import { describe, expect, it } from "vitest";
import {
  sealAnswer,
  sha256Hex,
  unsealPayload,
  verifyAnswerSeal,
  type LadderSealPayload,
  type QuestionSealPayload,
} from "../../shared/answer-seal";

describe("synchronous answer seals", () => {
  it("matches standard SHA-256 test vectors", () => {
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("verifies and unseals choice, cloze, and order payloads with Unicode explanations", () => {
    const choiceSeal = sealAnswer<QuestionSealPayload>("w1", "q1", "are", {
      a: "are",
      e: "friends 是复数，所以用 are。",
      h: "先看主语单复数。",
    });
    expect(verifyAnswerSeal(choiceSeal, "w1", "q1", "are")).toBe(true);
    expect(verifyAnswerSeal(choiceSeal, "w1", "q1", "is")).toBe(false);
    expect(verifyAnswerSeal(choiceSeal, "w2", "q1", "are")).toBe(false);
    expect(verifyAnswerSeal(choiceSeal, "w1", "q2", "are")).toBe(false);
    expect(unsealPayload<QuestionSealPayload>(choiceSeal, "w1", "q1")).toEqual({
      a: "are",
      e: "friends 是复数，所以用 are。",
      h: "先看主语单复数。",
    });

    const clozeAnswer = ["There", "are"];
    const clozeSeal = sealAnswer<QuestionSealPayload>("w1", "q2", clozeAnswer, {
      a: clozeAnswer,
      e: "two desks 用 There are。",
      h: "注意后面的名词单复数。",
    });
    expect(verifyAnswerSeal(clozeSeal, "w1", "q2", ["There", "are"])).toBe(
      true,
    );
    expect(verifyAnswerSeal(clozeSeal, "w1", "q2", ["There", "is"])).toBe(
      false,
    );
    expect(unsealPayload<QuestionSealPayload>(clozeSeal, "w1", "q2")).toEqual({
      a: ["There", "are"],
      e: "two desks 用 There are。",
      h: "注意后面的名词单复数。",
    });

    const orderAnswer = ["Where", "is", "the library", "?"];
    const ladderSeal = sealAnswer<LadderSealPayload>(
      "2026-11-23",
      "t1",
      orderAnswer,
      { a: orderAnswer, e: "询问地点把 Where 放最前面。" },
    );
    expect(
      verifyAnswerSeal(ladderSeal, "2026-11-23", "t1", [
        "Where",
        "is",
        "the library",
        "?",
      ]),
    ).toBe(true);
    expect(
      verifyAnswerSeal(ladderSeal, "2026-11-23", "t1", [
        "is",
        "Where",
        "the library",
        "?",
      ]),
    ).toBe(false);
    expect(
      unsealPayload<LadderSealPayload>(ladderSeal, "2026-11-23", "t1"),
    ).toEqual({
      a: orderAnswer,
      e: "询问地点把 Where 放最前面。",
    });
  });

  it("produces unique random salts and hides plaintext keys from wire JSON", () => {
    const first = sealAnswer("w1", "q1", "across from", {
      a: "across from",
      e: "在……对面",
      h: "看看路对面的标志",
      zh: "餐厅",
    });
    const second = sealAnswer("w1", "q1", "across from", {
      a: "across from",
      e: "在……对面",
      h: "看看路对面的标志",
      zh: "餐厅",
    });
    expect(first.s).not.toBe(second.s);
    expect(first.h).not.toBe(second.h);
    expect(first.c).not.toBe(second.c);
    const wire = JSON.stringify({ first, second });
    expect(wire).not.toMatch(
      /"(?:answer|explanation|scaffold_hint|hint|correct_answer|zh)":/,
    );
    expect(wire).not.toContain("across from");
    expect(wire).not.toContain("在……对面");
  });
});
