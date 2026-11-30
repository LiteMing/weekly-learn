import { z } from "zod";
import { answersEqual, answerSchema, type Answer } from "./answers";
import { unsealPayload, type SupportSealPayload } from "./answer-seal";
import type { SyncOperation } from "./answer-sync";
import type { PublicQuestion } from "./content";
import type { AnswerResult, Progress, WeekResponse } from "./types";

export const difficultyReasons = {
  vocabulary: "单词不懂",
  sentence: "连起来看不懂句子",
  attention: "粗心没看清",
} as const;
export const difficultyReasonSchema = z.enum([
  "vocabulary",
  "sentence",
  "attention",
]);
export type DifficultyReason = z.infer<typeof difficultyReasonSchema>;
export type SupportPhase =
  | "reason"
  | "cards"
  | "bridge"
  | "queued"
  | "resolved";
export type PracticeSupport = {
  id: string;
  question_id: string;
  phase: SupportPhase;
  reason: DifficultyReason | null;
  ready: boolean;
  word_index: number;
  word_total: number;
  card?: { id: string; en: string; zh?: string; flipped: boolean };
  bridge_index: number;
  bridge_total: number;
  reading_hint?: string;
  check?: { prompt: string; options: string[] };
  retry_hint?: string;
  retry_after_count?: number;
  question: PublicQuestion;
};
export type PracticeSupportResponse = {
  task: PracticeSupport;
  correct?: boolean;
  explanation?: string;
  replayed?: boolean;
};
export type SupportReport = {
  tasks: number;
  resolved: number;
  pending: number;
  reasons: Record<DifficultyReason, number>;
  word_reviews: number;
  extra_answers: number;
  retry_answers: number;
  students: {
    id: string;
    alias: string;
    reasons: Record<DifficultyReason, number>;
    pending: number;
    resolved: number;
    word_reviews: number;
    extra_answers: number;
    retry_answers: number;
    items: {
      question_id: string;
      tag: string;
      reason: DifficultyReason | null;
      phase: SupportPhase;
    }[];
  }[];
};

function stageIdsFor(data: WeekResponse, questionId: string) {
  const qs = data.week.stage1_base.some((q) => q.id === questionId)
    ? data.week.stage1_base
    : data.week.stage2_grammar;
  return new Set(qs.map((q) => q.id));
}

function isQueuedReady(
  task: PracticeSupport,
  answeredCount: number,
  stageSize: number,
) {
  return (
    task.phase === "queued" &&
    (answeredCount >= (task.retry_after_count ?? Number.POSITIVE_INFINITY) ||
      answeredCount >= stageSize)
  );
}

export function applyLocalSupportedAnswer(
  data: WeekResponse,
  q: PublicQuestion,
  answer: Answer,
  _durationMs: number,
  supportId: string,
  payload: SupportSealPayload,
): { next: WeekResponse; result: AnswerResult } {
  const correct = answersEqual(answer, payload.a);
  const stageIds = stageIdsFor(data, q.id);
  const beforeCount = data.progress.filter((p) =>
    stageIds.has(p.question_id),
  ).length;
  const nextProgress: Progress[] = [
    ...data.progress.filter((p) => p.question_id !== q.id),
    {
      question_id: q.id,
      answer,
      attempt_no: 1,
      correct: Number(correct),
      first_correct: Number(correct),
      retry_after: 0,
      ...(correct ? { explanation: payload.e, correct_answer: payload.a } : {}),
    },
  ];
  const afterCount = nextProgress.filter((p) =>
    stageIds.has(p.question_id),
  ).length;
  const nextSupport = (data.support || []).map((t) =>
    t.phase === "queued" && stageIds.has(t.question_id)
      ? { ...t, ready: isQueuedReady(t, afterCount, stageIds.size) }
      : t,
  );
  if (!correct) {
    nextSupport.push({
      id: supportId,
      question_id: q.id,
      phase: "reason",
      reason: null,
      ready: false,
      word_index: 0,
      word_total: payload.w.length,
      bridge_index: 0,
      bridge_total: payload.k.length,
      retry_after_count: beforeCount + 3,
      question: q,
    });
  }
  const result: AnswerResult = {
    correct,
    finished: correct,
    attempt_no: 1,
    retry_after: 0,
    support: nextSupport,
    ...(correct ? { explanation: payload.e, correct_answer: payload.a } : {}),
  };
  return {
    next: { ...data, progress: nextProgress, support: nextSupport },
    result,
  };
}

export function applyLocalSupportAction(
  data: WeekResponse,
  taskId: string,
  values: Record<string, unknown>,
  payload: SupportSealPayload,
): { next: WeekResponse; response: PracticeSupportResponse } | null {
  const tasks = data.support || [];
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return null;
  const stageIds = stageIdsFor(data, task.question_id);
  const answeredCount = data.progress.filter((p) =>
    stageIds.has(p.question_id),
  ).length;
  const action = values.action;
  const nextTask: PracticeSupport = { ...task };
  let correct: boolean | undefined;
  let explanation: string | undefined;

  if (action === "reason") {
    const parsedReason = difficultyReasonSchema.safeParse(values.reason);
    if (nextTask.phase !== "reason" || !parsedReason.success) return null;
    nextTask.reason = parsedReason.data;
    nextTask.word_index = 0;
    delete nextTask.card;
    delete nextTask.reading_hint;
    delete nextTask.check;
    delete nextTask.retry_hint;
    if (parsedReason.data === "vocabulary") {
      nextTask.phase = "cards";
      const firstWord = payload.w[0];
      if (firstWord)
        nextTask.card = { id: firstWord.i, en: firstWord.e, flipped: false };
    } else if (parsedReason.data === "sentence") {
      nextTask.phase = "bridge";
      nextTask.reading_hint = payload.r;
      const firstCheck = payload.k[nextTask.bridge_index];
      if (firstCheck)
        nextTask.check = { prompt: firstCheck.p, options: firstCheck.o };
    } else {
      nextTask.phase = "queued";
      nextTask.retry_hint = payload.h;
      nextTask.ready = isQueuedReady(nextTask, answeredCount, stageIds.size);
    }
  } else if (action === "flip") {
    const word = payload.w[nextTask.word_index];
    if (nextTask.phase !== "cards" || !word || values.card_id !== word.i)
      return null;
    nextTask.card = { id: word.i, en: word.e, flipped: true, zh: word.z };
  } else if (action === "remember") {
    const word = payload.w[nextTask.word_index];
    if (
      nextTask.phase !== "cards" ||
      !word ||
      values.card_id !== word.i ||
      !nextTask.card?.flipped
    )
      return null;
    nextTask.word_index++;
    if (nextTask.word_index >= payload.w.length) {
      nextTask.phase = "queued";
      delete nextTask.card;
      nextTask.retry_hint =
        nextTask.reason === "attention" ? payload.h : "先自己读一遍，再试试看。";
      nextTask.ready = isQueuedReady(nextTask, answeredCount, stageIds.size);
    } else {
      const nextWord = payload.w[nextTask.word_index];
      nextTask.card = { id: nextWord.i, en: nextWord.e, flipped: false };
    }
  } else if (action === "bridge") {
    const check = payload.k[nextTask.bridge_index];
    if (
      nextTask.phase !== "bridge" ||
      !check ||
      typeof values.answer !== "string" ||
      !check.o.includes(values.answer)
    )
      return null;
    correct = values.answer === check.a;
    if (correct) {
      explanation = check.e;
      nextTask.bridge_index++;
      if (nextTask.bridge_index >= payload.k.length) {
        nextTask.phase = "queued";
        delete nextTask.reading_hint;
        delete nextTask.check;
        nextTask.retry_hint =
          nextTask.reason === "attention"
            ? payload.h
            : "先自己读一遍，再试试看。";
        nextTask.ready = isQueuedReady(nextTask, answeredCount, stageIds.size);
      } else {
        const nextCheck = payload.k[nextTask.bridge_index];
        nextTask.check = { prompt: nextCheck.p, options: nextCheck.o };
      }
    } else {
      nextTask.phase = "reason";
      delete nextTask.reading_hint;
      delete nextTask.check;
    }
  } else if (action === "retry") {
    const parsedAnswer = answerSchema.safeParse(values.answer);
    if (
      !isQueuedReady(nextTask, answeredCount, stageIds.size) ||
      !parsedAnswer.success
    )
      return null;
    if (
      tasks.some(
        (t) =>
          t.id !== nextTask.id &&
          ["reason", "cards", "bridge"].includes(t.phase),
      )
    )
      return null;
    correct = answersEqual(parsedAnswer.data, payload.a);
    if (correct) {
      nextTask.phase = "resolved";
      delete nextTask.retry_hint;
      explanation = payload.e;
    } else {
      nextTask.phase = "reason";
      nextTask.word_index = 0;
      nextTask.bridge_index = 0;
      nextTask.retry_after_count = answeredCount + 2;
      nextTask.ready = false;
      delete nextTask.retry_hint;
    }
  } else {
    return null;
  }

  const nextSupport = tasks.map((item) =>
    item.id === nextTask.id ? nextTask : item,
  );
  return {
    next: { ...data, support: nextSupport },
    response: {
      task: nextTask,
      ...(correct !== undefined ? { correct } : {}),
      ...(explanation ? { explanation } : {}),
    },
  };
}

export function replayPendingSupportOps(
  data: WeekResponse,
  entries: SyncOperation[],
): WeekResponse {
  let current = data;
  const committed = new Set(data.committed_requests ?? []);
  const events = new Set(data.support_events ?? []);
  const allQuestions = [
    ...data.week.stage1_base,
    ...data.week.stage2_grammar,
  ];

  for (const op of entries) {
    if (op.endpoint === "/answer?incremental=1") {
      if (op.body.week_id !== current.week.week_id) continue;
      if (committed.has(op.id)) continue;
      const questionId = String(op.body.question_id);
      if (current.progress.some((p) => p.question_id === questionId)) continue;
      const q = allQuestions.find((item) => item.id === questionId);
      const seal = current.support_seals?.[questionId];
      const parsedAnswer = answerSchema.safeParse(op.body.answer);
      if (!q || !seal || !parsedAnswer.success) continue;
      const payload = unsealPayload<SupportSealPayload>(
        seal,
        current.week.week_id,
        questionId,
      );
      const supportId =
        typeof op.body.support_id === "string" ? op.body.support_id : op.id;
      current = applyLocalSupportedAnswer(
        current,
        q,
        parsedAnswer.data,
        Number(op.body.duration_ms) || 0,
        supportId,
        payload,
      ).next;
    } else if (op.endpoint.startsWith("/practice-support/")) {
      if (events.has(op.id)) continue;
      const taskId = op.endpoint.slice("/practice-support/".length);
      const task = current.support?.find((t) => t.id === taskId);
      if (!task || task.phase === "resolved") continue;
      const seal = current.support_seals?.[task.question_id];
      if (!seal) continue;
      const payload = unsealPayload<SupportSealPayload>(
        seal,
        current.week.week_id,
        task.question_id,
      );
      const applied = applyLocalSupportAction(
        current,
        taskId,
        op.body,
        payload,
      );
      if (!applied) continue;
      current = applied.next;
      if (op.body.action === "retry" && applied.response.correct) {
        const previous = current.progress.find(
          (p) => p.question_id === task.question_id,
        );
        current = {
          ...current,
          progress: [
            ...current.progress.filter(
              (p) => p.question_id !== task.question_id,
            ),
            {
              question_id: task.question_id,
              answer: op.body.answer as Answer,
              attempt_no: 2,
              correct: 1,
              first_correct: previous?.first_correct ?? 0,
              retry_after: 0,
              explanation: payload.e,
              correct_answer: payload.a,
            },
          ],
        };
      }
    }
  }
  return current;
}
