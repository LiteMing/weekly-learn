import { describe, expect, it } from "vitest";
import raw from "../../content/demo-week.json";
import nextRaw from "../../content/demo-next-week.json";
import { weekSchema } from "../../shared/content";
import {
  learningCalendar,
  parsePlannedWeeks,
  pendingWeeks,
} from "../../shared/calendar";

const current = weekSchema.parse(raw);
const next = weekSchema.parse(nextRaw);

describe("learning calendar", () => {
  it("preloads eight new next-week questions with cloze scaffolds and a clearly unverified source", () => {
    const questions = [...next.stage1_base, ...next.stage2_grammar];
    expect(questions).toHaveLength(8);
    expect(next.stage1_base.filter((q) => q.type === "cloze")).toHaveLength(2);
    expect(questions.some((q) => q.type === "order")).toBe(false);
    expect(next.source_status).toBe("demo");
    expect(next.study_plan?.study_week).toBe(9);
    const currentIds = new Set(
      [...current.stage1_base, ...current.stage2_grammar].map((q) => q.id),
    );
    expect(questions.some((q) => currentIds.has(q.id))).toBe(false);
  });

  it("orders the current and planned weeks and derives tasks without leaking question answers", () => {
    const result = learningCalendar([current], [next], current, []);
    expect(result.weeks.map((w) => [w.study_week, w.status])).toEqual([
      [8, "current"],
      [9, "planned"],
    ]);
    expect(result.weeks[1].textbook_progress).toContain("Section B");
    expect(result.weeks[1].tasks.map((t) => t.amount)).toEqual([
      "4 题",
      "4 题",
      "3 句话",
    ]);
    expect(result.weeks[1].tasks[2].optional).toBe(true);
    for (const key of [
      "answer",
      "explanation",
      "scaffold_hint",
      "options",
      "stage1_base",
      "stage2_grammar",
    ])
      expect(JSON.stringify(result)).not.toContain(`"${key}":`);
    expect(result.weeks[0].completed).toBe(0);
    expect(result.weeks[1].completed).toBeNull();
  });

  it("moves a published draft into the current week without duplicating it or resetting prior weeks", () => {
    const result = learningCalendar([current, next], [next], next, []);
    expect(result.weeks).toHaveLength(2);
    expect(result.weeks.map((w) => w.status)).toEqual(["past", "current"]);
    expect(pendingWeeks([current, next], [next], next)).toEqual([]);
    const revised = { ...next, week_id: "teacher-week-two" };
    expect(pendingWeeks([current, revised], [next], revised)).toEqual([]);
  });

  it("reads older weekly content without planning metadata and counts only current finished questions", () => {
    const { study_plan: _, ...old } = current;
    const result = learningCalendar([old], [next], old, [
      {
        question_id: "s1_q1",
        correct: 1,
        first_correct: 1,
        attempt_no: 1,
        answer: "across from",
        retry_after: 0,
      },
      {
        question_id: "s1_q2",
        correct: 0,
        first_correct: 0,
        attempt_no: 2,
        answer: "classroom",
        retry_after: 0,
      },
      {
        question_id: "s1_q3",
        correct: 0,
        first_correct: 0,
        attempt_no: 1,
        answer: ["Is", "any"],
        retry_after: 0,
      },
      {
        question_id: "other-week-question",
        correct: 1,
        first_correct: 1,
        attempt_no: 1,
        answer: "x",
        retry_after: 0,
      },
    ]);
    expect(result.weeks[0].study_week).toBe(1);
    expect(result.weeks[0].completed).toBe(2);
    expect(result.weeks[0].knowledge_points).toContain("方位词块");
    expect(result.weeks[0].textbook_progress).toContain(current.week_label);
  });

  it("validates preloaded weeks and rejects malformed planning metadata", () => {
    expect(parsePlannedWeeks(undefined)).toEqual([]);
    expect(parsePlannedWeeks(JSON.stringify([next]))).toEqual([next]);
    expect(() => parsePlannedWeeks("{}")).toThrow();
    for (const study_plan of [
      { ...next.study_plan, study_week: 0 },
      { ...next.study_plan, knowledge_points: [] },
      { ...next.study_plan, textbook_progress: " " },
    ])
      expect(weekSchema.safeParse({ ...next, study_plan }).success).toBe(false);
  });

  it("shows a teaching week once when an older published version still has historical records", () => {
    const { study_plan: _, ...legacy } = current;
    const old = { ...legacy, week_id: "demo-G7-U3-W1" };
    const result = learningCalendar([old, current], [next], current, []);
    expect(result.weeks.map((w) => w.week_id)).toEqual([
      current.week_id,
      next.week_id,
    ]);
    expect(result.weeks.map((w) => w.study_week)).toEqual([8, 9]);
    expect(pendingWeeks([old, legacy], [next], legacy)).toEqual([next]);
  });
});
