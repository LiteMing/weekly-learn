import { describe, expect, it } from "vitest";
import rawWeek from "../../content/demo-week.json";
import { weekSchema } from "../../shared/content";
import {
  durationSeconds,
  formatDuration,
  summarizeTiming,
} from "../../shared/timing";
import { makeReport, type AttemptRow } from "../../server/report";

describe("first-answer response time summaries", () => {
  it("returns missing values for no answers instead of reporting zero seconds", () => {
    expect(summarizeTiming([])).toEqual({
      count: 0,
      total_ms: 0,
      average_ms: null,
      median_ms: null,
      shortest_ms: null,
      longest_ms: null,
      correct_count: 0,
      correct_average_ms: null,
    });
  });

  it("calculates weighted means, even/odd medians and first-correct timing without discarding long pauses", () => {
    const summary = summarizeTiming([
      { duration_ms: 8000, correct: 1 },
      { duration_ms: 1000, correct: 1 },
      { duration_ms: 600000, correct: 1 },
      { duration_ms: 3000, correct: 0 },
    ]);
    expect(summary).toEqual({
      count: 4,
      total_ms: 612000,
      average_ms: 153000,
      median_ms: 5500,
      shortest_ms: 1000,
      longest_ms: 600000,
      correct_count: 3,
      correct_average_ms: 203000,
    });
    expect(
      summarizeTiming(
        [1000, 5000, 9000].map((duration_ms) => ({ duration_ms, correct: 0 })),
      ),
    ).toMatchObject({
      median_ms: 5000,
      average_ms: 5000,
      correct_count: 0,
      correct_average_ms: null,
    });
  });

  it("keeps real zero-duration and capped-day records but excludes invalid durations", () => {
    expect(
      summarizeTiming(
        [0, -1, NaN, Infinity, 100.5, 86400001, 86400000].map(
          (duration_ms) => ({ duration_ms, correct: 1 }),
        ),
      ),
    ).toMatchObject({
      count: 2,
      shortest_ms: 0,
      longest_ms: 86400000,
      average_ms: 43200000,
    });
  });

  it("separates retries, cohorts and out-of-scope questions, retaining individual evidence", () => {
    const week = weekSchema.parse(rawWeek);
    const q1 = week.stage1_base[0],
      q2 = week.stage1_base[1];
    const roster = [
      { id: "990701", alias: "测试甲", is_demo: 0, class_id: "sample-a" },
      { id: "990702", alias: "测试乙", is_demo: 0, class_id: "sample-a" },
      { id: "990801", alias: "测试丙", is_demo: 0, class_id: "sample-b" },
      { id: "111111", alias: "演示", is_demo: 1 },
    ];
    const row = (
      student_id: string,
      question_id: string,
      duration_ms: number,
      correct: number,
      attempt_no = 1,
    ): AttemptRow => ({
      student_id,
      question_id,
      duration_ms,
      correct,
      attempt_no,
      answer: '"answer"',
      rapid: 0,
      retry_after: 0,
    });
    const answers = [
      row("990701", q1.id, 1000, 0),
      row("990701", q1.id, 50000, 1, 2),
      row("990701", q2.id, 9000, 1),
      row("990801", q1.id, 3000, 1),
      row("111111", q1.id, 200000, 1),
      row("990701", "removed-question", 130000, 1),
      row("unknown", q1.id, 250000, 1),
    ];
    const report = makeReport(week, roster, answers, "real");
    expect(report).toMatchObject({
      first_answers: 3,
      first_accuracy: 2 / 3,
      timing: {
        count: 3,
        total_ms: 13000,
        average_ms: 13000 / 3,
        median_ms: 3000,
        correct_average_ms: 6000,
      },
    });
    expect(report.question_stats[0]).toMatchObject({
      id: q1.id,
      total: 2,
      accuracy: 0.5,
      timing: {
        count: 2,
        average_ms: 2000,
        median_ms: 2000,
        correct_average_ms: 3000,
      },
    });
    expect(report.question_stats[1].timing.average_ms).toBe(9000);
    expect(report.question_stats[2]).toMatchObject({
      total: 0,
      timing: { count: 0, average_ms: null },
    });
    expect(report.students[0]).toMatchObject({
      corrected: 1,
      timing: { average_ms: 5000, median_ms: 5000, correct_average_ms: 9000 },
      timing_answers: [
        {
          question_id: q1.id,
          correct: false,
          duration_ms: 1000,
          retry_duration_ms: 50000,
        },
        {
          question_id: q2.id,
          correct: true,
          duration_ms: 9000,
          retry_duration_ms: null,
        },
      ],
    });
    expect(report.students[1]).toMatchObject({
      timing: { count: 0, average_ms: null },
      timing_answers: [],
    });
    const seven = makeReport(
      week,
      roster.filter((s) => s.class_id === "sample-a"),
      answers,
      "real",
    );
    expect(seven.timing).toMatchObject({
      count: 2,
      average_ms: 5000,
      median_ms: 5000,
    });
    expect(seven.question_stats[0].total).toBe(1);
    expect(seven.students.flatMap((s) => s.timing_answers)).toHaveLength(2);
    expect(makeReport(week, roster, answers, "demo").timing).toMatchObject({
      count: 1,
      average_ms: 200000,
    });
  });

  it("formats seconds/minutes and exports explicit numeric seconds", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(NaN)).toBe("—");
    expect(formatDuration(0)).toBe("0.0 秒");
    expect(formatDuration(12)).toBe("<0.1 秒");
    expect(formatDuration(1250)).toBe("1.3 秒");
    expect(formatDuration(60000)).toBe("1.0 分");
    expect(formatDuration(3600000)).toBe("1.0 小时");
    expect(durationSeconds(null)).toBe("");
    expect(durationSeconds(86400000)).toBe("86400.000");
    expect(durationSeconds(1250)).toBe("1.250");
  });
});
