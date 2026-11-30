import {
  LADDER_TIERS,
  ladderTitles,
  titleIds,
  type TitleId,
} from "./ladder";
import type { WalletBalance } from "./wallet";

export { LADDER_TIERS, ladderTitles, titleIds, type TitleId };

export const boxPrice = 30;
export const TEN_DRAW_COUNT = 10;
export const tenBoxPrice = boxPrice * TEN_DRAW_COUNT;
export const SR_PITY_LIMIT = 6;
export const SSR_PITY_LIMIT = 18;

export const MYSTERY_GIFT_PRICE = 100;
export const SKIN_WISH_PRICE = 500;
export const MYSTERY_PERSONAL_LIMIT = 1;
export const WISH_PERSONAL_LIMIT = 1;
export const WISH_CLASS_LIMIT = 3;
export const WEEKLY_COIN_EARN_LIMIT = 200;

export const COIN_EARNING_RULES = [
  { label: "周练首答全对", reward: "+50 星币" },
  { label: "周练错题全部订正", reward: "+30 星币" },
  { label: "天梯每日首胜", reward: "+20 星币" },
  { label: "天梯每答对 1 题", reward: "+1 星币" },
  {
    label: "天梯周赛按段位结算",
    reward: "20~120 星币 + 对应头衔",
  },
] as const;

export const rarities = ["N", "R", "SR", "SSR"] as const;
export type Rarity = (typeof rarities)[number];

export const rarityMeta: Record<
  Rarity,
  {
    label: string;
    short: string;
    rateText: string;
    color: string;
    bg: string;
    glow: string;
  }
> = {
  N: {
    label: "普通",
    short: "N",
    rateText: "46%",
    color: "#2b6f63",
    bg: "#e5f4ef",
    glow: "#5cc8b4",
  },
  R: {
    label: "稀有",
    short: "R",
    rateText: "31%",
    color: "#1e5ea8",
    bg: "#e3f0ff",
    glow: "#4ba3ff",
  },
  SR: {
    label: "史诗",
    short: "SR",
    rateText: "17%",
    color: "#7c3aed",
    bg: "#f1e8ff",
    glow: "#b374ff",
  },
  SSR: {
    label: "传说",
    short: "SSR",
    rateText: "6%",
    color: "#b45309",
    bg: "#fff3cc",
    glow: "#fbbf24",
  },
};

export const cosmetics = {
  "theme-sky": {
    slot: "theme",
    rarity: "R",
    directPrice: 90,
    name: "晴空操场",
    tagline: "微风蓝天与跑道日光",
    colors: ["#dceeff", "#2864a3", "#ffcd70"],
  },
  "theme-sunset": {
    slot: "theme",
    rarity: "R",
    directPrice: 90,
    name: "落日校园",
    tagline: "傍晚教学楼的暖橘霞光",
    colors: ["#ffe9d8", "#9b412b", "#ffb95f"],
  },
  "theme-forest": {
    slot: "theme",
    rarity: "R",
    directPrice: 90,
    name: "秘境森屿",
    tagline: "林荫微光与清透抹茶绿",
    colors: ["#dff6ea", "#17694d", "#5cc98f"],
  },
  "theme-orbit": {
    slot: "theme",
    rarity: "SR",
    directPrice: 180,
    name: "星轨教室",
    tagline: "暮紫天幕与行星星轨",
    colors: ["#e9e7fa", "#514194", "#49bda6"],
  },
  "theme-sakura": {
    slot: "theme",
    rarity: "SR",
    directPrice: 180,
    name: "樱吹雪季",
    tagline: "轻粉花雾与春日漫游",
    colors: ["#ffeaf2", "#b83b6e", "#ff96bc"],
  },
  "theme-aurora": {
    slot: "theme",
    rarity: "SSR",
    directPrice: null,
    name: "极光星穹",
    tagline: "流动极光顶栏与星河辉光",
    colors: ["#0f1d38", "#38bdf8", "#a855f7"],
  },
  "effect-stars": {
    slot: "effect",
    rarity: "R",
    directPrice: 90,
    name: "星光四溅",
    tagline: "璀璨金星迸发与光环扩散",
    colors: ["#fff1c9", "#d58a09", "#f97316"],
  },
  "effect-bubbles": {
    slot: "effect",
    rarity: "R",
    directPrice: 90,
    name: "炫彩泡泡",
    tagline: "虹彩浮泡摇曳升空与水波涟漪",
    colors: ["#dff7f8", "#168596", "#7c7ce8"],
  },
  "effect-petals": {
    slot: "effect",
    rarity: "SR",
    directPrice: 180,
    name: "落樱缤纷",
    tagline: "漫天绯樱旋转飘舞与花雾光晕",
    colors: ["#ffe7f1", "#d9467a", "#f9a8d4"],
  },
  "effect-rays": {
    slot: "effect",
    rarity: "SR",
    directPrice: 180,
    name: "疾风雷电",
    tagline: "紫金双电弧爆裂与高压冲击波",
    colors: ["#f2e6ff", "#7c3aed", "#f59e0b"],
  },
  "effect-fireworks": {
    slot: "effect",
    rarity: "SSR",
    directPrice: null,
    name: "盛夏烟火",
    tagline: "夜空花火多色绽放与余烬星雨",
    colors: ["#fff0d9", "#e11d48", "#f59e0b"],
  },
  "effect-supernova": {
    slot: "effect",
    rarity: "SSR",
    directPrice: null,
    name: "星穹超新星",
    tagline: "极光棱镜冲击与星辰射线爆发",
    colors: ["#e0f2fe", "#4f46e5", "#06b6d4"],
  },
} as const;

export type CosmeticId = keyof typeof cosmetics;
export type CosmeticSlot = (typeof cosmetics)[CosmeticId]["slot"];
export type Equipment = {
  theme: CosmeticId | null;
  effect: CosmeticId | null;
  title: TitleId | null;
};
export type EquipSlot = keyof Equipment;

export const cosmeticIds = Object.keys(cosmetics) as CosmeticId[];
export const directBuyIds = cosmeticIds.filter(
  (id) => cosmetics[id].directPrice !== null,
);
export const defaultEquipment: Equipment = {
  theme: null,
  effect: null,
  title: null,
};

export type ShopPity = {
  sr: number;
  ssr: number;
  sr_limit: number;
  ssr_limit: number;
};

export type ShopDrawRecord = {
  id: number;
  reward_kind: "cosmetic" | "coins";
  rarity: Rarity;
  item: CosmeticId | null;
  coins_won: number;
  created_at: number;
};

export type ShopOrderKind = "cosmetic_buy" | "mystery_gift" | "skin_wish";

export type ShopOrder = {
  id: number;
  kind: ShopOrderKind;
  item: CosmeticId | null;
  title: string;
  note: string;
  code: string;
  price: number;
  status: "pending" | "fulfilled";
  created_at: number;
};

export type ShopQuotas = {
  mystery_used: number;
  mystery_limit: number;
  wish_used: number;
  wish_limit: number;
  wish_class_used: number;
  wish_class_limit: number;
};

export type WeeklyCoinEarnings = {
  earned: number;
  limit: number;
};

export type ShopState = {
  wallet: WalletBalance;
  owned: CosmeticId[];
  titles: TitleId[];
  equipped: Equipment;
  pity: ShopPity;
  total_draws: number;
  recent_draws: ShopDrawRecord[];
  orders: ShopOrder[];
  weekly_earnings: WeeklyCoinEarnings;
  quotas: ShopQuotas;
};

export type ShopDrawOutcome = {
  reward_kind: "cosmetic" | "coins";
  rarity: Rarity;
  item: CosmeticId | null;
  coins_won: number;
  is_new: boolean;
  pity_triggered: "ssr" | "sr" | null;
};

export type ShopDraw = ShopState & {
  reward_kind: "cosmetic" | "coins";
  rarity: Rarity;
  item: CosmeticId | null;
  coins_won: number;
  is_new: boolean;
  pity_triggered: "ssr" | "sr" | null;
  results: ShopDrawOutcome[];
  total_coins_won: number;
};

export type ShopOrderResponse = ShopState & {
  order: ShopOrder;
};

export type GachaRollResult = {
  reward_kind: "cosmetic" | "coins";
  rarity: Rarity;
  item: CosmeticId | null;
  coins_won: number;
  next_pity_sr: number;
  next_pity_ssr: number;
  pity_triggered: "ssr" | "sr" | null;
};

/**
 * 4-tier gacha engine with calibrated star-coin rewards and dual hard pity
 * (SR+ every 6 draws, SSR every 18 draws).
 * Post-collection long-run coin return averages ~10 coins/draw (~20 net cost per 30-coin box).
 */
export function rollGachaOutcome({
  owned,
  pitySr,
  pitySsr,
  rand = Math.random,
}: {
  owned: readonly CosmeticId[];
  pitySr: number;
  pitySsr: number;
  rand?: () => number;
}): GachaRollResult {
  const ownedSet = new Set<CosmeticId>(owned);
  let rarity: Rarity;
  let pity_triggered: "ssr" | "sr" | null = null;

  if (pitySsr + 1 >= SSR_PITY_LIMIT) {
    rarity = "SSR";
    pity_triggered = "ssr";
  } else if (pitySr + 1 >= SR_PITY_LIMIT) {
    rarity = rand() < 0.2 ? "SSR" : "SR";
    pity_triggered = "sr";
  } else {
    const r = rand();
    if (r < 0.06) rarity = "SSR";
    else if (r < 0.23) rarity = "SR";
    else if (r < 0.54) rarity = "R";
    else rarity = "N";
  }

  const next_pity_ssr = rarity === "SSR" ? 0 : pitySsr + 1;
  const next_pity_sr = rarity === "SSR" || rarity === "SR" ? 0 : pitySr + 1;

  if (rarity === "N") {
    const r = rand();
    const coins_won = r < 0.45 ? 3 : r < 0.85 ? 5 : 8;
    return {
      reward_kind: "coins",
      rarity,
      item: null,
      coins_won,
      next_pity_sr,
      next_pity_ssr,
      pity_triggered,
    };
  }

  const unownedInTier = cosmeticIds.filter(
    (id) => cosmetics[id].rarity === rarity && !ownedSet.has(id),
  );

  if (unownedInTier.length > 0) {
    const cosmeticChance =
      pity_triggered === "ssr" ? 1 : rarity === "R" ? 0.75 : 0.8;
    if (rand() < cosmeticChance) {
      const idx = Math.min(
        unownedInTier.length - 1,
        Math.floor(rand() * unownedInTier.length),
      );
      return {
        reward_kind: "cosmetic",
        rarity,
        item: unownedInTier[idx],
        coins_won: 0,
        next_pity_sr,
        next_pity_ssr,
        pity_triggered,
      };
    }
    const jackpot =
      rarity === "SSR"
        ? rand() < 0.65
          ? 40
          : 55
        : rarity === "SR"
          ? rand() < 0.65
            ? 18
            : 24
          : rand() < 0.65
            ? 10
            : 14;
    return {
      reward_kind: "coins",
      rarity,
      item: null,
      coins_won: jackpot,
      next_pity_sr,
      next_pity_ssr,
      pity_triggered,
    };
  }

  // Tier cosmetics all collected -> bounded coin prize (~10 coins EV across all tiers).
  const rebate =
    rarity === "SSR"
      ? rand() < 0.7
        ? 30
        : 45
      : rarity === "SR"
        ? rand() < 0.75
          ? 12
          : 18
        : rand() < 0.7
          ? 6
          : 10;
  return {
    reward_kind: "coins",
    rarity,
    item: null,
    coins_won: rebate,
    next_pity_sr,
    next_pity_ssr,
    pity_triggered,
  };
}
