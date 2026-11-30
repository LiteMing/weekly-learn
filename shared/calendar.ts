import { weekSchema, type Week } from "./content";
import type { Progress } from "./types";

export type CalendarTask = {
  title: string;
  detail: string;
  amount: string;
  optional: boolean;
};
export type CalendarWeek = {
  week_id: string;
  study_week: number;
  week_label: string;
  unit_title: string;
  textbook_progress: string;
  knowledge_points: string[];
  targets: string[];
  status: "current" | "planned" | "past";
  source_status: Week["source_status"];
  tasks: CalendarTask[];
  completed: number | null;
  total: number;
};
export type CalendarResponse = { weeks: CalendarWeek[] };

// A revised content version occupies the same teaching slot; keep its records in
// storage, but show only the current (or latest) version in the learning calendar.
function publishedSlots(published: Week[], active: Week) {
  const slots = new Map<string, Week>();
  for (const week of published) {
    const key = `${week.unit_title}|${week.week_label}`.replace(/[\s·]/g, "");
    if (slots.get(key)?.week_id !== active.week_id) slots.set(key, week);
  }
  return [...slots.values()];
}

export function pendingWeeks(published: Week[], planned: Week[], active: Week) {
  const slots = publishedSlots(published, active);
  const activeIndex = slots.findIndex((w) => w.week_id === active.week_id);
  const currentNumber = active.study_plan?.study_week ?? activeIndex + 1;
  return planned
    .filter(
      (w) =>
        !published.some((p) => p.week_id === w.week_id) &&
        (w.study_plan?.study_week ?? Infinity) > currentNumber,
    )
    .sort(
      (a, b) =>
        (a.study_plan?.study_week ?? Infinity) -
        (b.study_plan?.study_week ?? Infinity),
    );
}

// Only schedule summaries leave the server: no answers, hints or future question payloads.
export function learningCalendar(
  published: Week[],
  planned: Week[],
  active: Week,
  progress: Progress[],
): CalendarResponse {
  const next = pendingWeeks(published, planned, active);
  const weeks = [...publishedSlots(published, active), ...next].map(
    (week, index): CalendarWeek => {
      const questions = [...week.stage1_base, ...week.stage2_grammar];
      const current = week.week_id === active.week_id;
      const tags = (items: typeof questions) => [
        ...new Set(items.map((q) => q.tag)),
      ];
      return {
        week_id: week.week_id,
        study_week: week.study_plan?.study_week ?? index + 1,
        week_label: week.week_label,
        unit_title: week.unit_title,
        textbook_progress:
          week.study_plan?.textbook_progress ??
          `${week.unit_title} · ${week.week_label}`,
        knowledge_points: week.study_plan?.knowledge_points ?? tags(questions),
        targets: week.targets,
        status: current ? "current" : next.includes(week) ? "planned" : "past",
        source_status: week.source_status,
        tasks: [
          {
            title: week.learning_support ? "选择巩固" : "词块与填空",
            detail: tags(week.stage1_base).join("、"),
            amount: `${week.stage1_base.length} 题`,
            optional: false,
          },
          {
            title: week.learning_support ? "选词填空" : "语法自检",
            detail: tags(week.stage2_grammar).join("、"),
            amount: `${week.stage2_grammar.length} 题`,
            optional: false,
          },
          {
            title: week.stage3_challenge.title,
            detail: week.stage3_challenge.prompt,
            amount: `${week.stage3_challenge.min_sentences} 句话`,
            optional: true,
          },
        ],
        completed: current
          ? questions.filter((q) =>
              progress.some(
                (p) =>
                  p.question_id === q.id && (p.correct || p.attempt_no >= 2),
              ),
            ).length
          : null,
        total: questions.length,
      };
    },
  );
  return { weeks: weeks.sort((a, b) => a.study_week - b.study_week) };
}

export function parsePlannedWeeks(value: string | undefined): Week[] {
  return value ? weekSchema.array().max(60).parse(JSON.parse(value)) : [];
}
