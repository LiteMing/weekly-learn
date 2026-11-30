import { z } from "zod";
import { publicQuestion, questionSchema, type PublicQuestion } from "./content";
import type { Answer } from "./answers";
import type { AnswerSeal } from "./answer-seal";
import { robotConfigSchema, type RobotRun } from "./robot";
import { parkConfigSchema, type ParkState } from "./park";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const text = (max = 600) => z.string().trim().min(1).max(max);
export const guideLetterSchema = z.enum([
  "m",
  "M",
  "a",
  "A",
  "t",
  "T",
  "s",
  "S",
  "p",
  "P",
  "i",
  "I",
  "n",
  "N",
]);
export type GuideLetter = z.infer<typeof guideLetterSchema>;
const clipSchema = z.object({
  label: text(80),
  text: text(100),
  meaning: text(100).optional(),
  src: z.string().regex(/^\/media\/columns\/[a-zA-Z0-9_/-]+\.(mp3|wav|ogg)$/),
});
export type ColumnClip = z.infer<typeof clipSchema>;
const commonStep = { id, title: text(100), instruction: text(300) };
export const columnStepSchema = z.discriminatedUnion("kind", [
  z.object({ ...commonStep, kind: z.literal("park"), park: parkConfigSchema }),
  z.object({
    ...commonStep,
    kind: z.literal("robot"),
    robot: robotConfigSchema,
  }),
  z.object({
    ...commonStep,
    kind: z.literal("explain"),
    paragraphs: z.array(text()).min(1).max(8),
    example: z.object({ en: text(120), zh: text(120) }).optional(),
    letters: z.array(guideLetterSchema).min(1).max(6).optional(),
    picture: z.enum(["mat", "map", "sit", "person", "pan", "pin"]).optional(),
    image: z
      .object({
        src: z
          .string()
          .regex(
            /^\/media\/columns\/[a-zA-Z0-9_/-]+\.(svg|png|jpg|jpeg|webp)$/,
          ),
        alt: text(200),
      })
      .optional(),
  }),
  z.object({
    ...commonStep,
    kind: z.literal("listen"),
    clips: z.array(clipSchema).min(1).max(10),
  }),
  z.object({
    ...commonStep,
    kind: z.literal("practice"),
    question: questionSchema.refine((q) => q.type !== "order", {
      message: "专栏练习使用选择或连续填空，连词成句保留在天梯",
    }),
    clips: z.array(clipSchema).max(4).optional(),
  }),
  z.object({
    ...commonStep,
    kind: z.literal("paper"),
    letters: z.array(guideLetterSchema).max(6).optional(),
    tasks: z
      .array(
        z.object({
          mode: z.enum(["copy", "cover", "dictation"]),
          instruction: text(200),
          sample: text(120),
          clip: clipSchema.optional(),
        }),
      )
      .min(1)
      .max(6),
  }),
  z.object({
    ...commonStep,
    kind: z.literal("reflection"),
    prompt: text(),
    max_length: z.number().int().min(20).max(2000).default(500),
  }),
]);
export type ColumnStep = z.infer<typeof columnStepSchema>;
export type PublicColumnStep =
  | Exclude<ColumnStep, { kind: "practice" }>
  | (Omit<Extract<ColumnStep, { kind: "practice" }>, "question"> & {
      question: PublicQuestion;
    });

export const columnLessonSchema = z
  .object({
    id,
    version: z.number().int().min(1).max(10000),
    title: text(120),
    summary: text(200),
    goals: z.array(text(120)).min(1).max(6),
    status: z.enum(["draft", "published"]),
    source_note: text(600),
    prerequisites: z.array(id).max(20).default([]),
    steps: z.array(columnStepSchema).min(1).max(30),
  })
  .superRefine((lesson, ctx) => {
    if (new Set(lesson.steps.map((s) => s.id)).size !== lesson.steps.length)
      ctx.addIssue({ code: "custom", message: "同一小课内步骤 ID 不能重复" });
  });
export type ColumnLesson = z.infer<typeof columnLessonSchema>;
export type PublicColumnLesson = Omit<ColumnLesson, "steps" | "source_note"> & {
  steps: PublicColumnStep[];
};
export const columnMetadataSchema = z.object({
  schema_version: z.literal(1),
  id,
  title: text(100),
  subtitle: text(160),
  description: text(500),
  category: text(40),
  subject: text(60).optional(),
  edition_label: text(100),
  cover_text: text(12),
  sort_order: z.number().int().min(0).max(10000).default(100),
  status: z.enum(["draft", "published"]),
  hidden: z.boolean().optional(),
});
export const learningColumnSchema = columnMetadataSchema
  .extend({
    lessons: z.array(columnLessonSchema).min(1).max(200),
  })
  .superRefine((column, ctx) => {
    const positions = new Map(column.lessons.map((l, i) => [l.id, i]));
    if (positions.size !== column.lessons.length)
      ctx.addIssue({ code: "custom", message: "专栏中小课 ID 不能重复" });
    column.lessons.forEach((lesson, index) => {
      if (
        new Set(lesson.prerequisites).size !== lesson.prerequisites.length ||
        lesson.prerequisites.some(
          (key) => !positions.has(key) || positions.get(key)! >= index,
        )
      )
        ctx.addIssue({
          code: "custom",
          message: "前置小课必须存在且排在当前小课之前",
        });
    });
  });
export type LearningColumn = z.infer<typeof learningColumnSchema>;
export type ColumnMetadata = z.infer<typeof columnMetadataSchema>;

export function publicColumnLesson(lesson: ColumnLesson): PublicColumnLesson {
  const { source_note: _source, steps, ...rest } = lesson;
  return {
    ...rest,
    steps: steps.map((step) =>
      step.kind === "practice"
        ? { ...step, question: publicQuestion(step.question) }
        : step,
    ),
  };
}
export type ColumnStepProgress = {
  step_id: string;
  last_visited_at: number;
  completed_at: number | null;
  completion_source: "viewed" | "self" | "answer" | "reflection" | null;
  checked_at: number | null;
};
export type ColumnLocation = {
  lesson_id: string;
  version: number;
  step_id: string;
  title: string;
};
export type ColumnSummary = ColumnMetadata & {
  lesson_count: number;
  completed_lessons: number;
  resume: ColumnLocation | null;
  entry: ColumnLocation | null;
};
export type ColumnLessonSummary = Pick<
  ColumnLesson,
  "id" | "version" | "title" | "summary" | "goals"
> & {
  total_steps: number;
  completed_steps: number;
  started: boolean;
  unlocked: boolean;
};
export type ColumnDetail = {
  column: ColumnMetadata;
  lessons: ColumnLessonSummary[];
  resume: ColumnLocation | null;
};
export type ColumnPracticeResult = {
  correct: boolean;
  answer: Answer;
  attempt_count: number;
  hint?: string;
  explanation?: string;
  correct_answer?: Answer;
};
export type ColumnLessonResponse = {
  column: ColumnMetadata;
  lesson: PublicColumnLesson;
  lesson_number: number;
  lesson_count: number;
  progress: ColumnStepProgress[];
  responses: Record<string, ColumnPracticeResult | { text: string }>;
  seals?: Record<string, AnswerSeal>;
  committed_requests?: string[];
  robot_runs?: Record<string, RobotRun>;
  park_states?: Record<string, ParkState>;
  current_step_id: string;
  next_lesson: { id: string; version: number; title: string } | null;
  previous_lesson: ColumnLocation | null;
};
export type ColumnTeacherReport = {
  class_scope: import("./classes").ClassScope;
  cohort: "real" | "demo";
  column: ColumnMetadata;
  lessons: { id: string; version: number; title: string }[];
  students: {
    id: string;
    alias: string;
    completed_lessons: number;
    total_lessons: number;
    last_visited_at: number;
    paper: {
      lesson_id: string;
      version: number;
      step_id: string;
      title: string;
      checked_at: number | null;
    }[];
  }[];
};
export const columnStepWriteSchema = z
  .object({
    version: z.number().int().positive(),
    step_id: id,
  })
  .strict();
export const columnCompleteSchema = columnStepWriteSchema
  .extend({
    request_id: z.string().uuid(),
    text: z.string().trim().max(2000).optional(),
  })
  .strict();
