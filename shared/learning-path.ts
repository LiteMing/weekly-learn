export type LearningPath = {
  memory: import("./memory").MemorySummary;
  week_id: string;
  week_done: number;
  week_total: number;
  ladder_done: number;
  ladder_unlocked: boolean;
  review_unlocked: boolean;
  preview_access?: boolean;
};

export function weeklyCompletion(
  questionIds: string[],
  attempts: {
    question_id: string;
    correct: number;
    attempt_no: number;
    created_at: number;
  }[],
) {
  const completed = questionIds.map(
    (id) =>
      attempts
        .filter((a) => a.question_id === id && (a.correct || a.attempt_no >= 2))
        .sort((a, b) => a.created_at - b.created_at)[0],
  );
  const done = completed.filter((a) => a !== undefined).length;
  const total = questionIds.length;
  return {
    done,
    total,
    completed_at:
      total > 0 && done === total
        ? Math.max(...completed.map((a) => a!.created_at))
        : null,
  };
}
