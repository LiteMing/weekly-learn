import { z } from "zod";
import { sameTokens } from "./answers";
import type { AnswerSeal } from "./answer-seal";

export const POOLS = {
  core: {
    label: "同步巩固",
    short: "同步",
    note: "Starter–U3：旧知回顾与校园表达",
    score: 10,
  },
  preview: {
    label: "预习新知",
    short: "预习",
    note: "提前看看课程表达与新句型",
    score: 12,
  },
  extension: {
    label: "拓展挑战",
    short: "拓展",
    note: "阅读推理与连词成句",
    score: 15,
  },
} as const;
export function questionBaseScore(pool: Pool, repeated = false) {
  return Math.round(POOLS[pool].score * (repeated ? 0.5 : 1));
}
export const poolSchema = z.enum(["core", "preview", "extension"]);
export type Pool = z.infer<typeof poolSchema>;
export type PlayMode = "practice" | "ranked";
// Integer tenths keep browser previews and SQLite settlement identical.
export function comboMultiplierTenths(streak: number) {
  return Math.min(25, 10 + Math.max(0, Math.floor(streak) - 1) * 2);
}
export function comboScore(base: number, streak: number) {
  const multiplier = comboMultiplierTenths(streak) / 10;
  const score = Math.round(base * multiplier);
  return { score, base_score: base, bonus_score: score - base, multiplier };
}
export type LadderComboState = Record<
  PlayMode,
  { current: number; best: number }
>;
export const LADDER_TIERS = [
  {
    id: "title-bronze",
    name: "青铜探险家",
    minimum: 0,
    coins: 20,
    colors: ["#f7e8d8", "#9a5b2c", "#d98d52"],
  },
  {
    id: "title-silver",
    name: "白银守卫者",
    minimum: 200,
    coins: 40,
    colors: ["#eef2f6", "#4b5e73", "#94a3b8"],
  },
  {
    id: "title-gold",
    name: "黄金领航员",
    minimum: 500,
    coins: 60,
    colors: ["#fff5d6", "#a16207", "#f59e0b"],
  },
  {
    id: "title-diamond",
    name: "钻石学霸",
    minimum: 1000,
    coins: 80,
    colors: ["#e0f2fe", "#0369a1", "#38bdf8"],
  },
  {
    id: "title-legend",
    name: "巅峰传说",
    minimum: 2000,
    coins: 120,
    colors: ["#f3e8ff", "#6d28d9", "#eab308"],
  },
] as const;

export type LadderTier = (typeof LADDER_TIERS)[number];
export type TitleId = LadderTier["id"];
export const titleIds = [
  "title-bronze",
  "title-silver",
  "title-gold",
  "title-diamond",
  "title-legend",
] as const satisfies readonly TitleId[];
export const ladderTitles: Record<TitleId, LadderTier> = {
  "title-bronze": LADDER_TIERS[0],
  "title-silver": LADDER_TIERS[1],
  "title-gold": LADDER_TIERS[2],
  "title-diamond": LADDER_TIERS[3],
  "title-legend": LADDER_TIERS[4],
};

export function ladderTier(rating: number) {
  const index = Math.max(
    0,
    LADDER_TIERS.reduce(
      (last, tier, n) => (rating >= tier.minimum ? n : last),
      0,
    ),
  );
  const current = LADDER_TIERS[index];
  const next = LADDER_TIERS[index + 1];
  return {
    ...current,
    next: next ?? null,
    progress: next
      ? Math.min(
          1,
          Math.max(
            0,
            (rating - current.minimum) / (next.minimum - current.minimum),
          ),
        )
      : 1,
  };
}
export function tierReward(rating: number) {
  if (!Number.isFinite(rating) || rating <= 0) return 0;
  return ladderTier(rating).coins;
}
const ladderCommon = {
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  pool: poolSchema,
  topic: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(1800),
  explanation: z.string().min(1).max(1000),
};
const ladderChoiceSchema = z
  .object({
    ...ladderCommon,
    type: z.literal("choice").default("choice"),
    options: z.array(z.string().trim().min(1).max(240)).min(2).max(6),
    answer: z.string().min(1).max(240),
  })
  .superRefine((q, ctx) => {
    if (!q.options.includes(q.answer))
      ctx.addIssue({ code: "custom", message: "答案必须存在于选项中" });
    if (new Set(q.options).size !== q.options.length)
      ctx.addIssue({ code: "custom", message: "选项不能重复" });
  });
const ladderOrderSchema = z
  .object({
    ...ladderCommon,
    type: z.literal("order"),
    pool: z.literal("extension"),
    tokens: z.array(z.string().min(1).max(80)).min(3).max(24),
    answer: z.array(z.string().min(1).max(80)).min(3).max(24),
  })
  .superRefine((q, ctx) => {
    if (!sameTokens(q.tokens, q.answer))
      ctx.addIssue({
        code: "custom",
        message: "排序词块与答案须逐个对应（含重复词）",
      });
  });
// Default missing type to choice so previously frozen banks remain readable.
export const ladderQuestionSchema = z.union([
  ladderChoiceSchema,
  ladderOrderSchema,
]);
export const ladderBankSchema = z
  .object({
    schema_version: z.literal(1),
    bank_id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    title: z.string().trim().min(1).max(120),
    source_status: z.enum(["demo", "teacher_verified"]),
    source_reference: z.string().trim().min(1).max(500),
    questions: z.array(ladderQuestionSchema).min(3).max(240),
  })
  .superRefine((bank, ctx) => {
    if (new Set(bank.questions.map((q) => q.id)).size !== bank.questions.length)
      ctx.addIssue({ code: "custom", message: "题目 ID 不可重复" });
    for (const pool of Object.keys(POOLS))
      if (!bank.questions.some((q) => q.pool === pool))
        ctx.addIssue({ code: "custom", message: `${pool} 题池至少需要一题` });
  });
export type LadderBank = z.infer<typeof ladderBankSchema>;
export type LadderQuestion = z.infer<typeof ladderQuestionSchema>;
type WithoutAnswers<T> = T extends unknown
  ? Omit<T, "answer" | "explanation">
  : never;
export type PublicLadderQuestion = WithoutAnswers<LadderQuestion>;
export function publicLadderQuestion({
  answer: _answer,
  explanation: _explanation,
  ...q
}: LadderQuestion): PublicLadderQuestion {
  return q;
}
export function rankReward(rank: number) {
  if (!Number.isInteger(rank) || rank < 1) return 0;
  return rank === 1
    ? 100
    : rank === 2
      ? 80
      : rank === 3
        ? 60
        : rank <= 10
          ? 40
          : 20;
}
export function chinaCalendar(now: number) {
  const dayMs = 86400000;
  const local = new Date(now + 8 * 3600000);
  const day = local.toISOString().slice(0, 10);
  const dayStart = Date.parse(`${day}T00:00:00+08:00`);
  const start = dayStart - ((local.getUTCDay() + 6) % 7) * dayMs;
  return {
    day,
    dayStart,
    dayEnd: dayStart + dayMs,
    start,
    end: start + 7 * dayMs,
    seasonId: new Date(start + 8 * 3600000).toISOString().slice(0, 10),
  };
}
export type LadderTicket = {
  server_now?: number;
  rank_progress?: LadderRankProgress | null;
  seal?: AnswerSeal;
  id: string;
  mode: PlayMode;
  question: PublicLadderQuestion;
  expires_at: number;
  issued_at: number;
  potential_score: number;
  repeat_question: boolean;
  base_score: number;
};
export type LadderAnswer = {
  next_ticket?: LadderTicket;
  standing?: Pick<
    LadderOverview,
    "me" | "rank_progress" | "participants" | "combo"
  >;
  ticket_id: string;
  correct: boolean;
  answer: string | string[];
  explanation: string;
  score: number;
  base_score: number;
  bonus_score: number;
  streak: number;
  previous_streak: number;
  multiplier: number;
  replayed: boolean;
  repeat_question: boolean;
};
export type LadderRow = {
  entry_id: string;
  is_me: boolean;
  alias: string;
  equipped_title?: TitleId | null;
  rating: number;
  answered: number;
  correct: number;
  rank: number;
  projected_reward: number;
  best_streak: number;
};
export type LadderRankProgress = {
  rank: number;
  tied: boolean;
  points_to_advance: number | null;
  points_to_overtake: number | null;
  target_rank: number | null;
  next_question_rank: number | null;
  next_question_tied: boolean;
};
export function rankProgress(
  rating: number,
  otherRatings: number[],
  potentialScore = 0,
): LadderRankProgress {
  const rank =
    rating > 0 ? 1 + otherRatings.filter((score) => score > rating).length : 0;
  const higher = otherRatings.filter((score) => score > rating);
  const nextScore = higher.length ? Math.min(...higher) : null;
  const futureScore = rating + potentialScore;
  return {
    rank,
    tied: rating > 0 && otherRatings.includes(rating),
    // Matching the next score already improves RANK(), because equal scores share a place.
    points_to_advance:
      rank > 1 && nextScore !== null ? nextScore - rating : null,
    points_to_overtake:
      rank > 1 && nextScore !== null ? nextScore - rating + 1 : null,
    target_rank:
      rank > 1 && nextScore !== null
        ? 1 + otherRatings.filter((score) => score > nextScore).length
        : null,
    next_question_rank:
      potentialScore > 0
        ? 1 + otherRatings.filter((score) => score > futureScore).length
        : null,
    next_question_tied:
      potentialScore > 0 && otherRatings.includes(futureScore),
  };
}
export type LadderOverview = {
  season: {
    id: string;
    starts_at: number;
    ends_at: number;
    bank_title: string;
    source_status: LadderBank["source_status"];
    source_reference: string;
  };
  joined: boolean;
  cohort: "demo" | "real";
  daily_used: number;
  daily_limit: null;
  pools: { pool: Pool; total: number; eligible: number }[];
  leaderboard: LadderRow[];
  participants: number;
  me: LadderRow | null;
  rank_progress: LadderRankProgress | null;
  points: number;
  rewards: {
    season_id: string;
    rank: number;
    rating: number;
    points: number;
  }[];
  active_ticket: LadderTicket | null;
  combo: LadderComboState;
};

export type WhiteboardLadderSnapshot = {
  overview: LadderOverview;
  questions: LadderQuestion[];
  // Oldest exposure first, so completed pools can cycle in the same order.
  seen: string[];
  committed: string[];
};
