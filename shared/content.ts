import { z } from "zod";
import { answersEqual, sameTokens } from "./answers";

const smallText = z.string().trim().min(1).max(600);
export const supportCheckSchema = z
  .object({
    prompt: smallText,
    options: z.array(z.string().min(1).max(160)).min(2).max(4),
    answer: z.string().min(1).max(160),
    explanation: smallText,
  })
  .refine(
    (q) =>
      q.options.includes(q.answer) &&
      new Set(q.options).size === q.options.length,
    "补练选项须唯一且包含答案",
  );
export const questionSupportSchema = z.object({
  word_ids: z
    .array(z.string().min(1).max(80))
    .min(1)
    .max(3)
    .refine((ids) => new Set(ids).size === ids.length, "补练词条不可重复"),
  reading_hint: smallText,
  checks: z.array(supportCheckSchema).min(1).max(3),
});
const common = {
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/),
  prompt: smallText,
  tag: z.string().min(1).max(60),
  scaffold_hint: smallText,
  explanation: smallText,
  source_note: z.string().min(1).max(200),
  support: questionSupportSchema.optional(),
  scene: z.enum(["campus"]).optional(),
};
const choice = z
  .object({
    ...common,
    type: z.literal("choice"),
    options: z.array(z.string().min(1).max(160)).min(2).max(6),
    answer: z.string().min(1).max(160),
  })
  .superRefine((q, ctx) => {
    if (!q.options.includes(q.answer))
      ctx.addIssue({ code: "custom", message: "正确答案必须存在于选项中" });
    if (new Set(q.options).size !== q.options.length)
      ctx.addIssue({ code: "custom", message: "选项不能重复" });
  });
const order = z
  .object({
    ...common,
    type: z.literal("order"),
    tokens: z.array(z.string().min(1).max(80)).min(3).max(24),
    answer: z.array(z.string().min(1).max(80)).min(3).max(24),
  })
  .superRefine((q, ctx) => {
    if (!sameTokens(q.tokens, q.answer))
      ctx.addIssue({
        code: "custom",
        message: "气泡与答案中的词必须逐个对应（含重复词）",
      });
  });
const cloze = z
  .object({
    ...common,
    type: z.literal("cloze"),
    segments: z.array(z.string().max(160)).min(3).max(7),
    options: z
      .array(z.array(z.string().min(1).max(80)).min(2).max(4))
      .min(2)
      .max(6),
    answer: z.array(z.string().min(1).max(80)).min(2).max(6),
  })
  .superRefine((q, ctx) => {
    if (
      q.segments.length !== q.options.length + 1 ||
      q.answer.length !== q.options.length
    )
      ctx.addIssue({
        code: "custom",
        message: "句子片段数须比空格数多一，答案与空格逐一对应",
      });
    q.options.forEach((options, i) => {
      if (
        new Set(options).size !== options.length ||
        !options.includes(q.answer[i])
      )
        ctx.addIssue({
          code: "custom",
          message: `第 ${i + 1} 空选项不可重复，且须包含答案`,
        });
    });
  });
export const questionSchema = z.discriminatedUnion("type", [
  choice,
  order,
  cloze,
]);
export const weekSchema = z
  .object({
    schema_version: z.literal(1),
    week_id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    unit_title: z.string().min(1).max(120),
    week_label: z.string().min(1).max(80),
    edition_note: z.string().min(1).max(200),
    source_status: z.enum(["demo", "teacher_verified"]),
    source_reference: z.string().min(1).max(500),
    focus_summary: z.string().min(1).max(300),
    targets: z.array(z.string().min(1).max(120)).min(1).max(8),
    learning_support: z.literal(true).optional(),
    memory_priority_ids: z.array(z.string().min(1).max(80)).max(60).optional(),
    memory_unit: z
      .enum(["SU1", "SU2", "SU3", "U1", "U2", "U3", "U4", "U5", "U6", "U7"])
      .optional(),
    memory_required_count: z.number().int().min(1).max(2000).optional(),
    // Legacy range is only a fallback for titles without an identifiable unit.
    memory_units: z
      .array(
        z.enum(["SU1", "SU2", "SU3", "U1", "U2", "U3", "U4", "U5", "U6", "U7"]),
      )
      .max(10)
      .optional(),
    study_plan: z
      .object({
        study_week: z.number().int().min(1).max(60),
        textbook_progress: z.string().trim().min(1).max(200),
        knowledge_points: z
          .array(z.string().trim().min(1).max(80))
          .min(1)
          .max(8),
      })
      .optional(),
    stage1_base: z.array(questionSchema).min(1).max(20),
    stage2_grammar: z.array(questionSchema).min(1).max(20),
    stage3_challenge: z.object({
      title: smallText,
      prompt: smallText,
      min_sentences: z.number().int().min(1).max(6),
      required_keywords: z.array(z.string().min(1).max(60)).min(1).max(20),
      // 本周微表达要练的句型，如 ["There is", "There are"]。规则反馈据此判断"是否用上了
      // 目标句型"，不再把某个单元的句型写死在代码里。旧内容没有此字段时跳过句型判断。
      target_phrases: z
        .array(z.string().trim().min(1).max(60))
        .min(1)
        .max(8)
        .optional(),
    }),
  })
  .superRefine((week, ctx) => {
    const ids = [...week.stage1_base, ...week.stage2_grammar].map((q) => q.id);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({ code: "custom", message: "题目 ID 在同一周中不能重复" });
    if (
      week.learning_support &&
      [...week.stage1_base, ...week.stage2_grammar].some((q) => !q.support)
    )
      ctx.addIssue({
        code: "custom",
        message: "启用错因补练的每道题都需要词卡和句子补练内容",
      });
  });
export type Week = z.infer<typeof weekSchema>;
export type Question = z.infer<typeof questionSchema>;
type WithoutAnswers<T> = T extends unknown
  ? Omit<T, "answer" | "explanation" | "scaffold_hint" | "support">
  : never;
export type PublicQuestion = WithoutAnswers<Question>;
export type PublicWeek = Omit<Week, "stage1_base" | "stage2_grammar"> & {
  stage1_base: PublicQuestion[];
  stage2_grammar: PublicQuestion[];
};
export function publicQuestion({
  answer: _a,
  explanation: _e,
  scaffold_hint: _s,
  support: _support,
  ...q
}: Question): PublicQuestion {
  return q;
}
export function publicWeek(week: Week): PublicWeek {
  return {
    ...week,
    stage1_base: week.stage1_base.map(publicQuestion),
    stage2_grammar: week.stage2_grammar.map(publicQuestion),
  };
}
export function isCorrect(question: Question, answer: string | string[]) {
  return answersEqual(question.answer, answer);
}
export const feedbackSchema = z.object({
  is_valid: z.boolean(),
  score_stars: z.number().int().min(0).max(3),
  praise: z.string().max(500),
  correction: z.string().max(800),
  upgrade_tip: z.string().max(500),
});
export type Feedback = z.infer<typeof feedbackSchema> & {
  mode: "rules" | "ai";
  remaining: number | null;
};
