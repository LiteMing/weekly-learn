import type { Week } from "../shared/content";
import type { LadderBank } from "../shared/ladder";
import type { TermPlan } from "../shared/term";
export function fingerprint(value: unknown): string;
export const previousDefaults: Record<
  "week" | "next" | "term" | "bank",
  string
>;
export type FoundationSnapshot = {
  active_week?: string;
  week: Week | null;
  term: TermPlan | null;
  planned: Week[] | null;
  seasons: { id: string; bank: LadderBank }[];
};
export type FoundationRelease = {
  week: Week;
  next: Week;
  term: TermPlan;
  bank: LadderBank;
  past: Week[];
};
export function planFoundationRelease(
  snapshot: FoundationSnapshot,
  release: FoundationRelease,
  now?: number,
): { statements: string[]; notices: string[] };
export function refreshFoundationContent(config: {
  cli: string;
  persist: string[];
  root: string;
}): void;
