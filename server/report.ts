import { publicWeek, type Week } from "../shared/content";
import type { Report } from "../shared/types";
import { summarizeTiming, validDuration } from "../shared/timing";

export type StudentRow = {
  id: string;
  alias: string;
  is_demo: number;
  class_id?: string | null;
};
export type AttemptRow = {
  student_id: string;
  question_id: string;
  attempt_no: number;
  answer: string;
  correct: number;
  duration_ms: number;
  rapid: number;
  retry_after: number;
};
export function makeReport(
  week: Week,
  roster: StudentRow[],
  attempts: AttemptRow[],
  cohort: "demo" | "real",
): Report {
  const students = roster.filter(
    (s) => Boolean(s.is_demo) === (cohort === "demo"),
  );
  const allowed = new Set(students.map((s) => s.id));
  const questions = [...week.stage1_base, ...week.stage2_grammar];
  const questionIds = new Set(questions.map((q) => q.id));
  const rows = attempts.filter(
    (a) => allowed.has(a.student_id) && questionIds.has(a.question_id),
  );
  const first = rows.filter((a) => a.attempt_no === 1);
  const labels = new Map(students.map((s) => [s.id, `${s.id}号·${s.alias}`]));
  const latest = (student: string) => {
    const map = new Map<string, AttemptRow>();
    for (const row of rows.filter((a) => a.student_id === student)) {
      if (
        !map.has(row.question_id) ||
        map.get(row.question_id)!.attempt_no < row.attempt_no
      )
        map.set(row.question_id, row);
    }
    return [...map.values()];
  };
  const summary = students.map((s) => {
    const initial = first.filter((a) => a.student_id === s.id);
    const final = latest(s.id);
    return {
      id: s.id,
      alias: s.alias,
      ...(s.class_id !== undefined ? { class_id: s.class_id } : {}),
      attempted: initial.length,
      done: final.filter((a) => a.correct || a.attempt_no === 2).length,
      total: questions.length,
      accuracy: initial.length
        ? initial.reduce((n, a) => n + a.correct, 0) / initial.length
        : 0,
      corrected: final.filter((a) => a.attempt_no === 2 && a.correct).length,
      timing: summarizeTiming(initial),
      timing_answers: questions.flatMap((q) => {
        const answer = initial.find((a) => a.question_id === q.id);
        if (!answer) return [];
        const retry = final.find(
          (a) => a.question_id === q.id && a.attempt_no === 2,
        );
        return [
          {
            question_id: q.id,
            correct: answer.correct === 1,
            duration_ms: validDuration(answer.duration_ms)
              ? answer.duration_ms
              : null,
            retry_duration_ms:
              retry && validDuration(retry.duration_ms)
                ? retry.duration_ms
                : null,
          },
        ];
      }),
    };
  });
  const clusters = new Map<string, Set<string>>();
  for (const q of questions) {
    for (const a of first.filter((a) => a.question_id === q.id && !a.correct)) {
      if (!clusters.has(q.tag)) clusters.set(q.tag, new Set());
      clusters.get(q.tag)!.add(labels.get(a.student_id)!);
    }
  }
  return {
    week: publicWeek(week),
    cohort,
    roster_count: students.length,
    participants: new Set(first.map((a) => a.student_id)).size,
    completed: summary.filter((s) => s.done === questions.length).length,
    first_accuracy: first.length
      ? first.reduce((n, a) => n + a.correct, 0) / first.length
      : 0,
    first_answers: first.length,
    timing: summarizeTiming(first),
    question_stats: questions.map((q) => {
      const answers = first.filter((a) => a.question_id === q.id);
      return {
        id: q.id,
        prompt: q.prompt,
        tag: q.tag,
        total: answers.length,
        accuracy: answers.length
          ? answers.reduce((sum, a) => sum + a.correct, 0) / answers.length
          : 0,
        timing: summarizeTiming(answers),
      };
    }),
    top_errors: questions
      .map((q) => {
        const answers = first.filter((a) => a.question_id === q.id);
        const wrong = answers.filter((a) => !a.correct);
        const counts = new Map<string, number>();
        for (const a of wrong) {
          const value: string | string[] = JSON.parse(a.answer);
          const label = Array.isArray(value) ? value.join(" ") : value;
          counts.set(label, (counts.get(label) || 0) + 1);
        }
        return {
          id: q.id,
          prompt: q.prompt,
          tag: q.tag,
          total: answers.length,
          wrong: wrong.length,
          rate: answers.length ? wrong.length / answers.length : 0,
          distractor: [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || "",
          explanation: q.explanation,
        };
      })
      .filter((q) => q.wrong > 0)
      .sort((a, b) => b.rate - a.rate || b.total - a.total)
      .slice(0, 3),
    clusters: [...clusters].map(([tag, ids]) => ({ tag, students: [...ids] })),
    signals: students.flatMap((s) => {
      const initial = first.filter((a) => a.student_id === s.id);
      const all = rows.filter((a) => a.student_id === s.id);
      const rapid = all.reduce((n, a) => n + a.rapid, 0);
      const duration = initial.reduce((n, a) => n + a.duration_ms, 0);
      const accuracy = initial.length
        ? initial.reduce((n, a) => n + a.correct, 0) / initial.length
        : 0;
      const full = initial.length === questions.length;
      return rapid >= 3 || (full && duration < 45000 && accuracy < 0.3)
        ? [
            {
              student: labels.get(s.id)!,
              rapid,
              duration,
              accuracy,
              reason:
                rapid >= 3
                  ? "多次快速误答，建议当面确认"
                  : "完成较快且首答正确率较低，建议当面确认",
            },
          ]
        : [];
    }),
    students: summary,
  };
}
