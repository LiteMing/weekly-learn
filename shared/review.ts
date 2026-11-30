import {
  publicQuestion,
  type PublicQuestion,
  type Question,
  type Week,
} from "./content";
import type { AnswerSeal } from "./answer-seal";

// 每周回访量刻意很小：它是"再确认一下"，不是补课或加练。
export const REVIEW_LIMIT = 3;
export type FirstAttempt = {
  week_id: string;
  question_id: string;
  correct: number;
};
export type ReviewAttempt = {
  week_id: string; // 作答时的当前周
  source_week_id: string; // 题目所在的周
  question_id: string;
  attempt_no: number;
  correct: number;
};
export type ReviewStatus = "due" | "retry" | "done" | "missed";
export type ReviewItem = {
  key: string;
  source_week_id: string;
  source_week_label: string;
  tag: string;
  tag_wrong: number;
  question: PublicQuestion;
  status: ReviewStatus;
  attempt_no: number;
  // 由服务端按状态补充；选取函数本身不携带提示与答案。
  hint?: string;
  explanation?: string;
  correct_answer?: string | string[];
};
export type ReviewResponse = {
  items: ReviewItem[];
  limit: number;
  seals?: Record<string, AnswerSeal>;
};
export type ReviewResult = {
  correct: boolean;
  finished: boolean;
  attempt_no: number;
  hint?: string;
  explanation?: string;
  correct_answer?: string | string[];
};
export const reviewKey = (weekId: string, questionId: string) =>
  `${weekId}:${questionId}`;
export const weekQuestions = (week: Week): Question[] => [
  ...week.stage1_base,
  ...week.stage2_grammar,
];

// 确定性选取，不调用模型：往期首次答错的题按标签聚合，错得多的标签优先，
// 各标签轮流出题以覆盖不同错点。本周的题不回访；往周已回访答对的题不再出现。
// 本周内的回访结果只改变状态、不改变名单，避免学生做着做着清单变了。
export function selectReviewItems(
  weeks: Week[],
  activeWeekId: string,
  first: FirstAttempt[],
  reviews: ReviewAttempt[],
  limit = REVIEW_LIMIT,
): ReviewItem[] {
  const active = weeks.find((w) => w.week_id === activeWeekId);
  const sameSlot = (a: Week, b: Week) =>
    `${a.unit_title}|${a.week_label}`.replace(/[\s·]/g, "") ===
    `${b.unit_title}|${b.week_label}`.replace(/[\s·]/g, "");
  const order = new Map(weeks.map((week, index) => [week.week_id, index]));
  const logicalKey = (week: Week, question: Question) =>
    `${week.unit_title}|${week.week_label}|${question.id}|${JSON.stringify(question)}`;
  const settledRevisions = new Set(
    reviews
      .filter((r) => r.correct && r.week_id !== activeWeekId)
      .flatMap((r) => {
        const w = weeks.find((w) => w.week_id === r.source_week_id);
        const q = w && weekQuestions(w).find((q) => q.id === r.question_id);
        return w && q ? [logicalKey(w, q)] : [];
      }),
  );
  const settled = new Set(
    reviews
      .filter((r) => r.correct && r.week_id !== activeWeekId)
      .map((r) => reviewKey(r.source_week_id, r.question_id)),
  );
  const byTag = new Map<string, { week: Week; question: Question }[]>();
  const seenRevisions = new Set<string>();
  for (const attempt of [...first].sort(
    (a, b) => (order.get(b.week_id) ?? -1) - (order.get(a.week_id) ?? -1),
  )) {
    if (attempt.correct || attempt.week_id === activeWeekId) continue;
    const week = weeks.find((w) => w.week_id === attempt.week_id);
    // A content revision is still the same teaching week. Carrying its
    // unchanged answers forward must not create immediate "past" mistakes.
    if (week && active && sameSlot(week, active)) continue;
    const question =
      week && weekQuestions(week).find((q) => q.id === attempt.question_id);
    if (!week || !question) continue;
    const logical = logicalKey(week, question);
    if (seenRevisions.has(logical) || settledRevisions.has(logical)) continue;
    seenRevisions.add(logical);
    if (settled.has(reviewKey(week.week_id, question.id))) continue;
    byTag.set(question.tag, [
      ...(byTag.get(question.tag) ?? []),
      { week, question },
    ]);
  }
  const groups = [...byTag.entries()].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
  );
  for (const [, list] of groups)
    list.sort(
      (a, b) =>
        order.get(b.week.week_id)! - order.get(a.week.week_id)! ||
        a.question.id.localeCompare(b.question.id),
    );
  const picked: { week: Week; question: Question }[] = [];
  for (let round = 0; picked.length < limit; round++) {
    const row = groups.flatMap(([, list]) =>
      list[round] ? [list[round]] : [],
    );
    if (!row.length) break;
    picked.push(...row.slice(0, limit - picked.length));
  }
  return picked.map(({ week, question }) => {
    const mine = reviews.filter(
      (r) =>
        r.week_id === activeWeekId &&
        r.source_week_id === week.week_id &&
        r.question_id === question.id,
    );
    const attemptNo = Math.max(0, ...mine.map((r) => r.attempt_no));
    return {
      key: reviewKey(week.week_id, question.id),
      source_week_id: week.week_id,
      source_week_label: week.week_label,
      tag: question.tag,
      tag_wrong: byTag.get(question.tag)!.length,
      question: publicQuestion(question),
      status: mine.some((r) => r.correct)
        ? "done"
        : attemptNo >= 2
          ? "missed"
          : attemptNo === 1
            ? "retry"
            : "due",
      attempt_no: attemptNo,
    };
  });
}

export type ReviewSummary = {
  students: { student: string; items: number; done: number; tags: string[] }[];
  tags: { tag: string; students: string[] }[];
};
// 教师视图：谁有待回访的错点、集中在哪些标签。只作备课线索，不是掌握度结论。
export function reviewSummary(
  weeks: Week[],
  activeWeekId: string,
  students: { id: string; alias: string }[],
  first: (FirstAttempt & { student_id: string })[],
  reviews: (ReviewAttempt & { student_id: string })[],
): ReviewSummary {
  const tags = new Map<string, string[]>();
  const rows = students.flatMap((s) => {
    const items = selectReviewItems(
      weeks,
      activeWeekId,
      first.filter((a) => a.student_id === s.id),
      reviews.filter((r) => r.student_id === s.id),
    );
    if (!items.length) return [];
    const label = `${s.id}号·${s.alias}`;
    const own = [...new Set(items.map((item) => item.tag))];
    for (const tag of own) tags.set(tag, [...(tags.get(tag) ?? []), label]);
    return [
      {
        student: label,
        items: items.length,
        done: items.filter((item) => item.status === "done").length,
        tags: own,
      },
    ];
  });
  return {
    students: rows,
    tags: [...tags.entries()]
      .map(([tag, list]) => ({ tag, students: list }))
      .sort((a, b) => b.students.length - a.students.length),
  };
}
