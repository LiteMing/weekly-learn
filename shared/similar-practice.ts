import type { AnswerSeal } from "./answer-seal";
import type { PublicQuestion } from "./content";

export const similarPracticeAnswerEndpoint =
  "/similar-practice/answer?incremental=1" as const;

export type SimilarPracticeStatus = {
  ai_enabled: boolean;
  available: number;
  queued: number;
  working: number;
  failed: number;
};

export type SimilarPracticeQuestion = {
  question: PublicQuestion;
  seal: AnswerSeal;
  attempt_no: number;
  previous_answer?: string | string[];
};
