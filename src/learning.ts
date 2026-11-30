import type { PublicQuestion } from "../shared/content";
import type { Answer } from "../shared/answers";
import type { AnswerResult, WeekResponse } from "../shared/types";

export const finished = (q: PublicQuestion, data: WeekResponse) =>
  data.progress.some(
    (p) => p.question_id === q.id && (Boolean(p.correct) || p.attempt_no >= 2),
  );

export function applyAnswer(
  data: WeekResponse,
  questionId: string,
  answer: Answer,
  result: AnswerResult,
): WeekResponse {
  const previous = data.progress.find((p) => p.question_id === questionId);
  return {
    ...data,
    progress: [
      ...data.progress.filter((p) => p.question_id !== questionId),
      {
        question_id: questionId,
        answer,
        attempt_no: result.attempt_no,
        correct: Number(result.correct),
        first_correct:
          previous?.first_correct ??
          (result.attempt_no === 1 ? Number(result.correct) : 0),
        retry_after: result.retry_after,
        explanation: result.explanation,
        correct_answer: result.correct_answer,
        hint: result.hint,
        gap_results: result.gap_results,
      },
    ],
    support: result.support ?? data.support,
  };
}
