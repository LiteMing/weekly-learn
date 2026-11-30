import { z } from "zod";
import type { Week } from "./content";

export const unitIds = [
  "SU1",
  "SU2",
  "SU3",
  "U1",
  "U2",
  "U3",
  "U4",
  "U5",
  "U6",
  "U7",
] as const;
export const unitIdSchema = z.enum(unitIds);
export type UnitId = z.infer<typeof unitIdSchema>;
export const vocabularyCardSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,80}$/),
  unit: unitIdSchema,
  en: z.string().trim().min(1).max(100),
  zh: z.string().trim().min(1).max(180),
  kind: z.enum(["word", "phrase"]),
  note: z.string().max(100).optional(),
  source_page: z.number().int().min(1).max(200),
});
export const vocabularyBankSchema = z
  .object({
    bank_id: z.string().min(1).max(100),
    source: z.object({
      title: z.string(),
      url: z.url(),
      retrieved_at: z.string(),
      edition_note: z.string(),
      selection_note: z.string(),
    }),
    cards: z.array(vocabularyCardSchema).min(1).max(2000),
  })
  .superRefine((bank, ctx) => {
    if (new Set(bank.cards.map((c) => c.id)).size !== bank.cards.length)
      ctx.addIssue({ code: "custom", message: "词条 ID 不可重复" });
    const keys = bank.cards.map((c) => `${c.unit}:${c.en.toLowerCase()}`);
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: "custom", message: "同一单元的词条不可重复" });
  });
export type VocabularyCard = z.infer<typeof vocabularyCardSchema>;
export type VocabularyBank = z.infer<typeof vocabularyBankSchema>;
export const memoryDeckSchema = z.object({
  deck_version: z.literal(2).optional(),
  week_id: z.string(),
  bank_id: z.string(),
  units: z.array(unitIdSchema),
  cards: z.array(vocabularyCardSchema).max(2000),
});
export type MemoryDeck = z.infer<typeof memoryDeckSchema>;
export type MemoryProgress = {
  card_id: string;
  status: "again" | "known";
  reviewed_at: number;
  passed_at?: number | null;
};
export const memoryRequirementSchema = z.object({
  label: z.string().trim().min(1).max(120),
  card_ids: z
    .array(z.string().regex(/^[a-z0-9_-]{1,80}$/))
    .min(1)
    .max(2000)
    .refine((ids) => new Set(ids).size === ids.length, "必做词条不可重复"),
});
export type MemoryRequirement = z.infer<typeof memoryRequirementSchema>;
export type MemoryResponse = MemoryDeck & {
  progress: MemoryProgress[];
  required_count?: number;
  requirement?: MemoryRequirement;
  /** Prior learned units available for extra review after crossing the weekly threshold. */
  review_cards?: VocabularyCard[];
};
export type MemorySummary = {
  known: number;
  total: number;
  passed: number;
  required: number;
  unlocked: boolean;
};
export type MemoryScope = "auto" | "unit" | "review";
export const DEFAULT_MEMORY_REQUIRED = 10;

export function completedUnits(
  week: Pick<Week, "unit_title" | "memory_units">,
): UnitId[] {
  if (week.memory_units) return [...week.memory_units];
  const starter = /^Starter\s+Unit\s*([1-3])\b/i.exec(week.unit_title);
  const main = /^Unit\s*([1-7])\b/i.exec(week.unit_title);
  const current = starter ? `SU${starter[1]}` : main ? `U${main[1]}` : null;
  return current ? unitIds.slice(0, unitIds.indexOf(current as UnitId)) : [];
}

export function currentMemoryUnits(
  week: Pick<Week, "unit_title" | "memory_unit" | "memory_units">,
): UnitId[] {
  if (week.memory_unit) return [week.memory_unit];
  const starter = /^Starter\s+Unit\s*([1-3])\b/i.exec(week.unit_title);
  const main = /^Unit\s*([1-7])\b/i.exec(week.unit_title);
  if (starter) return [`SU${starter[1]}` as UnitId];
  if (main) return [`U${main[1]}` as UnitId];
  return week.memory_units ? [...new Set(week.memory_units)] : [];
}

/** One reproducible deck per published learning week, frozen server-side on first use. */
export function buildMemoryDeck(week: Week, bank: VocabularyBank): MemoryDeck {
  const units = currentMemoryUnits(week);
  const unique = new Map<string, VocabularyCard>();
  for (const card of bank.cards) {
    if (units.includes(card.unit) && !unique.has(card.en.toLowerCase()))
      unique.set(card.en.toLowerCase(), card);
  }
  return {
    deck_version: 2,
    week_id: week.week_id,
    bank_id: bank.bank_id,
    units,
    cards: [...unique.values()].sort((a, b) => {
      const priority = week.memory_priority_ids || [];
      const rank = (id: string) =>
        priority.includes(id) ? priority.indexOf(id) : priority.length;
      return rank(a.id) - rank(b.id);
    }),
  };
}

/** Prior-unit cards ordered most-recent unit first (e.g. U3 -> U2 -> U1 -> SU3 -> SU2 -> SU1). */
export function buildReviewMemoryCards(
  week: Pick<Week, "unit_title" | "memory_units">,
  bank: VocabularyBank,
  excludeCards: VocabularyCard[] = [],
): VocabularyCard[] {
  const units = [...completedUnits(week)].reverse();
  if (!units.length) return [];
  const seen = new Set(excludeCards.map((c) => c.en.toLowerCase()));
  const byUnit = new Map<UnitId, VocabularyCard[]>();
  for (const unit of units) byUnit.set(unit, []);
  for (const card of bank.cards) {
    byUnit.get(card.unit)?.push(card);
  }
  const result: VocabularyCard[] = [];
  for (const unit of units) {
    for (const card of byUnit.get(unit) ?? []) {
      const key = card.en.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(card);
    }
  }
  return result;
}

export function memorySummary(data: MemoryResponse): MemorySummary {
  const known = new Set(
    data.progress.filter((p) => p.status === "known").map((p) => p.card_id),
  );
  const passed = new Set(
    data.progress
      .filter((p) => p.passed_at != null || p.status === "known")
      .map((p) => p.card_id),
  );
  const requiredIds = data.requirement
    ? new Set(data.requirement.card_ids)
    : null;
  const allCards = data.review_cards?.length
    ? [...data.cards, ...data.review_cards]
    : data.cards;
  const target = requiredIds
    ? allCards.filter((c) => requiredIds.has(c.id))
    : data.cards;
  const required = requiredIds
    ? requiredIds.size
    : Math.min(
        data.required_count ?? DEFAULT_MEMORY_REQUIRED,
        data.cards.length,
      );
  const count = target.filter((c) => passed.has(c.id)).length;
  return {
    total: data.cards.length,
    known: data.cards.filter((c) => known.has(c.id)).length,
    passed: count,
    required,
    unlocked: required > 0 && count >= required,
  };
}

export function pendingMemoryCards(
  data: MemoryResponse,
  scope: MemoryScope = "auto",
): VocabularyCard[] {
  const progress = new Map(data.progress.map((p) => [p.card_id, p]));
  const required = new Set(
    data.requirement?.card_ids.filter((id) => {
      const p = progress.get(id);
      return p?.passed_at == null && p?.status !== "known";
    }),
  );
  const unlocked = memorySummary(data).unlocked;
  const reviewCards =
    unlocked && data.review_cards?.length ? data.review_cards : [];
  if (scope === "review" && reviewCards.length) {
    const pendingReview = reviewCards.filter(
      (c) => progress.get(c.id)?.status !== "known",
    );
    return [...(pendingReview.length ? pendingReview : reviewCards)].sort(
      (a, b) =>
        (progress.get(a.id)?.reviewed_at ?? 0) -
        (progress.get(b.id)?.reviewed_at ?? 0),
    );
  }
  const extraRequired = (data.review_cards ?? []).filter((c) =>
    required.has(c.id),
  );
  const primaryCards = extraRequired.length
    ? [...data.cards, ...extraRequired]
    : data.cards;
  const pending = primaryCards.filter(
    (c) => required.has(c.id) || progress.get(c.id)?.status !== "known",
  );
  if (pending.length) {
    return [...pending].sort(
      (a, b) =>
        Number(required.has(b.id)) - Number(required.has(a.id)) ||
        (progress.get(a.id)?.reviewed_at ?? 0) -
          (progress.get(b.id)?.reviewed_at ?? 0),
    );
  }
  if (scope === "auto" && reviewCards.length) {
    const pendingReview = reviewCards.filter(
      (c) => progress.get(c.id)?.status !== "known",
    );
    const pool = pendingReview.length
      ? pendingReview
      : [...data.cards, ...reviewCards];
    return [...pool].sort(
      (a, b) =>
        (progress.get(a.id)?.reviewed_at ?? 0) -
        (progress.get(b.id)?.reviewed_at ?? 0),
    );
  }
  return [...data.cards].sort(
    (a, b) =>
      (progress.get(a.id)?.reviewed_at ?? 0) -
      (progress.get(b.id)?.reviewed_at ?? 0),
  );
}

export function unitLabel(unit: UnitId) {
  return unit.startsWith("SU")
    ? `Starter Unit ${unit.slice(2)}`
    : `Unit ${unit.slice(1)}`;
}
