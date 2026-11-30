import { z } from "zod";
import type { CalendarResponse, CalendarWeek } from "./calendar";

const text = (max: number) => z.string().trim().min(1).max(max);

// 学期大纲只描述"教什么、按什么顺序"，不含题目。它可以先于任何一周的题库存在，
// 也可以随教学进度反复修改；题目内容仍由不可覆盖的周题库（weekSchema）承载。
export const termWeekSchema = z.object({
  study_week: z.number().int().min(1).max(60),
  week_label: text(80),
  unit_title: text(120),
  textbook_progress: text(200),
  focus: text(300),
  knowledge_points: z.array(text(80)).min(1).max(8),
  note: z.string().trim().max(200).optional(),
});
export const termPlanSchema = z
  .object({
    schema_version: z.literal(1),
    term_id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    title: text(120),
    subject: text(40),
    grade: text(40),
    edition: text(200),
    source_status: z.enum(["demo", "teacher_verified"]),
    source_reference: text(500),
    focus_summary: text(300),
    weeks: z.array(termWeekSchema).min(1).max(60),
  })
  .superRefine((term, ctx) => {
    const numbers = term.weeks.map((week) => week.study_week);
    if (new Set(numbers).size !== numbers.length)
      ctx.addIssue({ code: "custom", message: "学习周序号不能重复" });
  });
export type TermPlan = z.infer<typeof termPlanSchema>;
export type TermWeek = z.infer<typeof termWeekSchema>;
export type TermHeader = Omit<TermPlan, "weeks" | "schema_version">;

export type RoadmapWeek = Omit<CalendarWeek, "status" | "week_id"> & {
  week_id: string | null;
  // outline：大纲里已排，但教师还没有准备这一周的题目。
  status: "past" | "current" | "planned" | "outline";
  focus: string;
  note: string;
};
export type Roadmap = {
  term: TermHeader | null;
  current_study_week: number | null;
  weeks: RoadmapWeek[];
};

export function termHeader(term: TermPlan): TermHeader {
  const { weeks: _weeks, schema_version: _version, ...header } = term;
  return header;
}

// 路线图 = 学期大纲 ∪ 已发布周 ∪ 待发布周。有题目的周以题库为准，大纲只补充"本周主线"与备注。
export function buildRoadmap(
  term: TermPlan | null,
  calendar: CalendarResponse,
  doneByWeek: Record<string, number> = {},
): Roadmap {
  const current =
    calendar.weeks.find((week) => week.status === "current")?.study_week ??
    null;
  const outline = new Map(
    (term?.weeks ?? []).map((week) => [week.study_week, week]),
  );
  const covered = new Set(calendar.weeks.map((week) => week.study_week));
  const weeks: RoadmapWeek[] = calendar.weeks.map((week) => ({
    ...week,
    completed:
      week.status === "planned"
        ? null
        : (week.completed ?? doneByWeek[week.week_id] ?? 0),
    focus: outline.get(week.study_week)?.focus ?? "",
    note: outline.get(week.study_week)?.note ?? "",
  }));
  for (const plan of term?.weeks ?? []) {
    if (covered.has(plan.study_week)) continue;
    weeks.push({
      week_id: null,
      study_week: plan.study_week,
      week_label: plan.week_label,
      unit_title: plan.unit_title,
      textbook_progress: plan.textbook_progress,
      knowledge_points: plan.knowledge_points,
      targets: [],
      status:
        current !== null && plan.study_week < current ? "past" : "outline",
      source_status: term!.source_status,
      tasks: [],
      completed: null,
      total: 0,
      focus: plan.focus,
      note: plan.note ?? "",
    });
  }
  return {
    term: term ? termHeader(term) : null,
    current_study_week: current,
    weeks: weeks.sort((a, b) => a.study_week - b.study_week),
  };
}
