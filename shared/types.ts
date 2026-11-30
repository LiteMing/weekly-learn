import type { PublicWeek } from "./content";
import type { AnswerSeal } from "./answer-seal";
import type { MemorySummary } from "./memory";
import type { TimingSummary } from "./timing";
import type { WalletBalance } from "./wallet";
import type { Equipment } from "./shop";
export type User = {
  role: "student" | "teacher";
  id: string | null;
  alias: string;
  is_demo: boolean;
  wallet?: WalletBalance;
  equipped?: Equipment;
};
export type Progress = {
  question_id: string;
  correct: number;
  first_correct: number;
  attempt_no: number;
  retry_after: number;
  answer: string | string[];
  hint?: string;
  explanation?: string;
  correct_answer?: string | string[];
  gap_results?: boolean[];
};
export type AnswerResult = {
  support?: import("./practice-support").PracticeSupport[];
  correct: boolean;
  finished: boolean;
  attempt_no: number;
  hint?: string;
  explanation?: string;
  correct_answer?: string | string[];
  retry_after: number;
  gap_results?: boolean[];
};
export type WeekResponse = {
  support?: import("./practice-support").PracticeSupport[];
  week: PublicWeek;
  progress: Progress[];
  ai_mode: "rules" | "ai";
  memory?: MemorySummary;
  preview_access?: boolean;
  seals?: Record<string, AnswerSeal>;
  support_seals?: Record<string, AnswerSeal>;
  committed_requests?: string[];
  support_events?: string[];
};
export type StudySummary = {
  questions: { total: number; weekly: number; ladder: number; columns: number };
  ladder: { season_id: string; score: number };
  words: number;
  columns: { total: number; unseen: number };
};
export type Report = {
  support?: import("./practice-support").SupportReport;
  class_scope?: import("./classes").ClassScope;
  week: PublicWeek;
  cohort: "demo" | "real";
  roster_count: number;
  participants: number;
  completed: number;
  first_accuracy: number;
  first_answers: number;
  timing: TimingSummary;
  question_stats: {
    id: string;
    prompt: string;
    tag: string;
    total: number;
    accuracy: number;
    timing: TimingSummary;
  }[];
  top_errors: {
    id: string;
    prompt: string;
    tag: string;
    total: number;
    wrong: number;
    rate: number;
    distractor: string;
    explanation: string;
  }[];
  clusters: { tag: string; students: string[] }[];
  signals: {
    student: string;
    rapid: number;
    duration: number;
    accuracy: number;
    reason: string;
  }[];
  students: {
    id: string;
    alias: string;
    class_id?: string | null;
    attempted: number;
    done: number;
    total: number;
    accuracy: number;
    corrected: number;
    timing: TimingSummary;
    timing_answers: {
      question_id: string;
      correct: boolean;
      duration_ms: number | null;
      retry_duration_ms: number | null;
    }[];
  }[];
};
