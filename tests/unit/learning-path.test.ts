import { describe, expect, it } from "vitest";
import { weeklyCompletion } from "../../shared/learning-path";

describe("learning path weekly completion", () => {
  it("requires all current questions, without counting old or unfinished answers", () => {
    expect(
      weeklyCompletion(
        ["a", "b"],
        [
          { question_id: "a", correct: 1, attempt_no: 1, created_at: 10 },
          { question_id: "b", correct: 0, attempt_no: 1, created_at: 20 },
          { question_id: "old", correct: 1, attempt_no: 1, created_at: 30 },
        ],
      ),
    ).toEqual({ done: 1, total: 2, completed_at: null });
  });
  it("counts corrected and twice-attempted questions, using the final completion time", () => {
    expect(
      weeklyCompletion(
        ["a", "b"],
        [
          { question_id: "a", correct: 0, attempt_no: 1, created_at: 10 },
          { question_id: "b", correct: 1, attempt_no: 1, created_at: 20 },
          { question_id: "a", correct: 0, attempt_no: 2, created_at: 30 },
        ],
      ),
    ).toEqual({ done: 2, total: 2, completed_at: 30 });
  });
  it("does not unlock an empty week or move completion when attempts are replayed", () => {
    expect(weeklyCompletion([], []).completed_at).toBeNull();
    expect(
      weeklyCompletion(
        ["a"],
        [
          { question_id: "a", correct: 1, attempt_no: 1, created_at: 30 },
          { question_id: "a", correct: 1, attempt_no: 2, created_at: 90 },
        ],
      ),
    ).toEqual({ done: 1, total: 1, completed_at: 30 });
  });
});
