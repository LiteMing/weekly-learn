import { z } from "zod";
import {
  boxPrice,
  cosmeticIds,
  cosmetics,
  defaultEquipment,
  ladderTitles,
  MYSTERY_GIFT_PRICE,
  MYSTERY_PERSONAL_LIMIT,
  rollGachaOutcome,
  SKIN_WISH_PRICE,
  SR_PITY_LIMIT,
  SSR_PITY_LIMIT,
  TEN_DRAW_COUNT,
  tenBoxPrice,
  titleIds,
  WEEKLY_COIN_EARN_LIMIT,
  WISH_CLASS_LIMIT,
  WISH_PERSONAL_LIMIT,
  type CosmeticId,
  type Equipment,
  type GachaRollResult,
  type Rarity,
  type ShopDraw,
  type ShopDrawOutcome,
  type ShopDrawRecord,
  type ShopOrder,
  type ShopOrderKind,
  type ShopOrderResponse,
  type ShopState,
  type TitleId,
} from "../shared/shop";
import type { WalletBalance } from "../shared/wallet";
import { ApiError, json, readJson, type Env } from "./env";
import { balanceQuery } from "./wallet";

type EquippedRow = { slot: keyof Equipment; item_id: string };
type ItemRow = { item_id: string };
type DrawRow = {
  id: number;
  request_id?: string;
  reward_kind: "cosmetic" | "coins";
  rarity: Rarity;
  item_id: CosmeticId | null;
  coins_won: number;
  pity_sr: number;
  pity_ssr: number;
  created_at: number;
};
type OrderRow = {
  id: number;
  kind: ShopOrderKind;
  item_id: CosmeticId | null;
  title: string;
  note: string;
  code: string;
  price: number;
  status: "pending" | "fulfilled";
  created_at: number;
};
type CountRow = { n: number };
type QuotaRow = {
  mystery_used: number;
  wish_used: number;
  wish_class_used: number;
};

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const RARITY_RANK: Record<Rarity, number> = { N: 0, R: 1, SR: 2, SSR: 3 };

function pickHighlight(outcomes: ShopDrawOutcome[]): ShopDrawOutcome {
  let best = outcomes[0];
  for (let i = 1; i < outcomes.length; i++) {
    const cand = outcomes[i];
    const diff = RARITY_RANK[cand.rarity] - RARITY_RANK[best.rarity];
    if (diff > 0) {
      best = cand;
      continue;
    }
    if (diff < 0) continue;
    const candScore =
      (cand.reward_kind === "cosmetic" ? 2 : 0) + (cand.is_new ? 1 : 0);
    const bestScore =
      (best.reward_kind === "cosmetic" ? 2 : 0) + (best.is_new ? 1 : 0);
    if (candScore > bestScore) {
      best = cand;
    } else if (candScore === bestScore && cand.coins_won > best.coins_won) {
      best = cand;
    }
  }
  return best;
}

function generateVoucherCode(prefix: string): string {
  let body = "";
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  for (const b of bytes) body += CODE_CHARS[b % CODE_CHARS.length];
  return `${prefix}-${body}`;
}

function toOrder(row: OrderRow): ShopOrder {
  return {
    id: row.id,
    kind: row.kind,
    item: row.item_id && row.item_id in cosmetics ? row.item_id : null,
    title: row.title,
    note: row.note,
    code: row.code,
    price: row.price,
    status: row.status,
    created_at: row.created_at,
  };
}

function equipmentQuery(env: Env, studentId: string) {
  return env.DB.prepare(
    "SELECT slot,item_id FROM cosmetic_equipment WHERE student_id=?",
  ).bind(studentId);
}

function readEquipment(rows: EquippedRow[]): Equipment {
  const equipped: Equipment = { ...defaultEquipment };
  for (const row of rows) {
    if (row.slot === "title") {
      if (row.item_id in ladderTitles) equipped.title = row.item_id as TitleId;
    } else if (
      row.item_id in cosmetics &&
      cosmetics[row.item_id as CosmeticId].slot === row.slot
    ) {
      equipped[row.slot] = row.item_id as CosmeticId;
    }
  }
  return equipped;
}

export async function studentEquipment(env: Env, studentId: string) {
  return readEquipment(
    (await equipmentQuery(env, studentId).all<EquippedRow>()).results,
  );
}

async function shopState(env: Env, studentId: string): Promise<ShopState> {
  const now = Date.now();
  const [balance, owned, equipped, recent, total, orders, weeklyEarned, quotas] =
    await env.DB.batch<
      | WalletBalance
      | ItemRow
      | EquippedRow
      | DrawRow
      | CountRow
      | OrderRow
      | QuotaRow
    >([
      balanceQuery(env, studentId),
      env.DB.prepare(
        "SELECT item_id FROM student_cosmetics WHERE student_id=? ORDER BY acquired_at,item_id",
      ).bind(studentId),
      equipmentQuery(env, studentId),
      env.DB.prepare(
        `SELECT id,reward_kind,rarity,item_id,coins_won,pity_sr,pity_ssr,created_at
        FROM shop_draws WHERE student_id=? ORDER BY id DESC LIMIT 12`,
      ).bind(studentId),
      env.DB.prepare("SELECT COUNT(*) n FROM shop_draws WHERE student_id=?").bind(
        studentId,
      ),
      env.DB.prepare(
        `SELECT id,kind,item_id,title,note,code,price,status,created_at
        FROM shop_orders WHERE student_id=? ORDER BY id DESC LIMIT 20`,
      ).bind(studentId),
      env.DB.prepare(
        `SELECT COALESCE(SUM(amount),0) AS n FROM student_wallet_entries
        WHERE student_id=?
          AND kind IN ('ladder_correct','ladder_first_win','weekly_perfect','weekly_corrected','ladder_rank_reward')
          AND date(created_at / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')
            = date(? / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days')`,
      ).bind(studentId, now),
      env.DB.prepare(
        `SELECT
          (SELECT COUNT(*) FROM shop_orders WHERE student_id=? AND kind='mystery_gift') AS mystery_used,
          (SELECT COUNT(*) FROM shop_orders WHERE student_id=? AND kind='skin_wish') AS wish_used,
          (SELECT COUNT(*) FROM shop_orders o JOIN students s ON s.id=o.student_id
            WHERE o.kind='skin_wish'
              AND COALESCE(s.class_id,'')=COALESCE((SELECT class_id FROM students WHERE id=?),'')) AS wish_class_used`,
      ).bind(studentId, studentId, studentId),
    ]);
  const ownedIds = (owned.results as ItemRow[]).map((row) => row.item_id);
  const recentRows = recent.results as DrawRow[];
  const latest = recentRows[0];
  const recentDraws: ShopDrawRecord[] = recentRows.map((row) => ({
    id: row.id,
    reward_kind: row.reward_kind,
    rarity: row.rarity,
    item: row.item_id,
    coins_won: row.coins_won,
    created_at: row.created_at,
  }));
  const quotaRow = (quotas.results[0] as QuotaRow | undefined) ?? {
    mystery_used: 0,
    wish_used: 0,
    wish_class_used: 0,
  };
  return {
    wallet: (balance.results[0] as WalletBalance | undefined) ?? {
      balance: 0,
      version: 0,
    },
    owned: ownedIds.filter((id): id is CosmeticId => id in cosmetics),
    titles: ownedIds.filter((id): id is TitleId => id in ladderTitles),
    equipped: readEquipment(equipped.results as EquippedRow[]),
    pity: {
      sr: latest?.pity_sr ?? 0,
      ssr: latest?.pity_ssr ?? 0,
      sr_limit: SR_PITY_LIMIT,
      ssr_limit: SSR_PITY_LIMIT,
    },
    total_draws: (total.results[0] as CountRow | undefined)?.n ?? 0,
    recent_draws: recentDraws,
    orders: (orders.results as OrderRow[]).map(toOrder),
    weekly_earnings: {
      earned: Math.min(
        WEEKLY_COIN_EARN_LIMIT,
        (weeklyEarned.results[0] as CountRow | undefined)?.n ?? 0,
      ),
      limit: WEEKLY_COIN_EARN_LIMIT,
    },
    quotas: {
      mystery_used: quotaRow.mystery_used,
      mystery_limit: MYSTERY_PERSONAL_LIMIT,
      wish_used: quotaRow.wish_used,
      wish_limit: WISH_PERSONAL_LIMIT,
      wish_class_used: quotaRow.wish_class_used,
      wish_class_limit: WISH_CLASS_LIMIT,
    },
  };
}

export async function handleShop(
  request: Request,
  env: Env,
  studentId: string,
  route: string,
) {
  if (route === "GET /api/shop") return json(await shopState(env, studentId));

  if (route === "POST /api/shop/draw") {
    const { request_id, count } = z
      .object({
        request_id: z.string().uuid(),
        count: z.union([z.literal(1), z.literal(10)]).default(1),
      })
      .strict()
      .parse(await readJson(request));

    if (count === 1) {
      const existing = await env.DB.prepare(
        `SELECT id,reward_kind,rarity,item_id,coins_won,pity_sr,pity_ssr,created_at
        FROM shop_draws WHERE student_id=? AND request_id=?`,
      )
        .bind(studentId, request_id)
        .first<DrawRow>();
      if (existing) {
        const state = await shopState(env, studentId);
        const outcome: ShopDrawOutcome = {
          reward_kind: existing.reward_kind,
          rarity: existing.rarity,
          item: existing.item_id,
          coins_won: existing.coins_won,
          is_new: existing.reward_kind === "cosmetic",
          pity_triggered: null,
        };
        const result: ShopDraw = {
          ...state,
          ...outcome,
          results: [outcome],
          total_coins_won: existing.coins_won,
        };
        return json(result);
      }

      const before = await shopState(env, studentId);
      if (before.wallet.balance < boxPrice) {
        throw new ApiError(409, "星币不足");
      }

      const roll = rollGachaOutcome({
        owned: before.owned,
        pitySr: before.pity.sr,
        pitySsr: before.pity.ssr,
      });
      const now = Date.now();

      const [, receipt] = await env.DB.batch<DrawRow>([
        env.DB.prepare(
          `INSERT INTO shop_draws(
            student_id,request_id,reward_kind,rarity,item_id,coins_won,price,pity_sr,pity_ssr,created_at
          )
          SELECT ?,?,?,?,?,?,?,?,?,?
          WHERE EXISTS(SELECT 1 FROM student_wallets WHERE student_id=? AND balance>=?)
            AND NOT EXISTS(SELECT 1 FROM shop_draws WHERE student_id=? AND request_id=?)`,
        ).bind(
          studentId,
          request_id,
          roll.reward_kind,
          roll.rarity,
          roll.item,
          roll.coins_won,
          boxPrice,
          roll.next_pity_sr,
          roll.next_pity_ssr,
          now,
          studentId,
          boxPrice,
          studentId,
          request_id,
        ),
        env.DB.prepare(
          `SELECT id,reward_kind,rarity,item_id,coins_won,pity_sr,pity_ssr,created_at
          FROM shop_draws WHERE student_id=? AND request_id=?`,
        ).bind(studentId, request_id),
      ]);

      const settled = receipt.results[0];
      if (!settled) throw new ApiError(409, "星币不足");

      const after = await shopState(env, studentId);
      const outcome: ShopDrawOutcome = {
        reward_kind: settled.reward_kind,
        rarity: settled.rarity,
        item: settled.item_id,
        coins_won: settled.coins_won,
        is_new:
          settled.reward_kind === "cosmetic" &&
          settled.item_id !== null &&
          !before.owned.includes(settled.item_id),
        pity_triggered: roll.pity_triggered,
      };
      const response: ShopDraw = {
        ...after,
        ...outcome,
        results: [outcome],
        total_coins_won: settled.coins_won,
      };
      return json(response);
    }

    // 10-pull batch draw (atomic & idempotent via deterministic slot keys `${request_id}:1..10`)
    const slotKeys = Array.from(
      { length: TEN_DRAW_COUNT },
      (_, idx) => `${request_id}:${idx + 1}`,
    );
    const slotSet = new Set(slotKeys);
    const existingBatch = (
      await env.DB.prepare(
        `SELECT id,request_id,reward_kind,rarity,item_id,coins_won,pity_sr,pity_ssr,created_at
        FROM shop_draws WHERE student_id=? AND request_id LIKE ? ORDER BY id ASC`,
      )
        .bind(studentId, `${request_id}:%`)
        .all<DrawRow>()
    ).results.filter((row) => row.request_id && slotSet.has(row.request_id));

    if (existingBatch.length === TEN_DRAW_COUNT) {
      const state = await shopState(env, studentId);
      const outcomes: ShopDrawOutcome[] = existingBatch.map((row) => ({
        reward_kind: row.reward_kind,
        rarity: row.rarity,
        item: row.item_id,
        coins_won: row.coins_won,
        is_new: row.reward_kind === "cosmetic",
        pity_triggered: null,
      }));
      const highlight = pickHighlight(outcomes);
      const totalCoinsWon = outcomes.reduce((sum, o) => sum + o.coins_won, 0);
      const replay: ShopDraw = {
        ...state,
        ...highlight,
        results: outcomes,
        total_coins_won: totalCoinsWon,
      };
      return json(replay);
    }

    const before = await shopState(env, studentId);
    if (before.wallet.balance < tenBoxPrice) {
      throw new ApiError(409, "星币不足");
    }

    const workingOwned: CosmeticId[] = [...before.owned];
    let pitySr = before.pity.sr;
    let pitySsr = before.pity.ssr;
    const rolls: GachaRollResult[] = [];
    for (let i = 0; i < TEN_DRAW_COUNT; i++) {
      const roll = rollGachaOutcome({
        owned: workingOwned,
        pitySr,
        pitySsr,
      });
      if (roll.reward_kind === "cosmetic" && roll.item) {
        workingOwned.push(roll.item);
      }
      pitySr = roll.next_pity_sr;
      pitySsr = roll.next_pity_ssr;
      rolls.push(roll);
    }

    const now = Date.now();
    const firstKey = slotKeys[0];
    const statements = rolls.map((roll, idx) => {
      const key = slotKeys[idx];
      if (idx === 0) {
        return env.DB.prepare(
          `INSERT INTO shop_draws(
            student_id,request_id,reward_kind,rarity,item_id,coins_won,price,pity_sr,pity_ssr,created_at
          )
          SELECT ?,?,?,?,?,?,?,?,?,?
          WHERE EXISTS(SELECT 1 FROM student_wallets WHERE student_id=? AND balance>=?)
            AND NOT EXISTS(SELECT 1 FROM shop_draws WHERE student_id=? AND request_id=?)`,
        ).bind(
          studentId,
          key,
          roll.reward_kind,
          roll.rarity,
          roll.item,
          roll.coins_won,
          boxPrice,
          roll.next_pity_sr,
          roll.next_pity_ssr,
          now,
          studentId,
          tenBoxPrice,
          studentId,
          key,
        );
      }
      return env.DB.prepare(
        `INSERT INTO shop_draws(
          student_id,request_id,reward_kind,rarity,item_id,coins_won,price,pity_sr,pity_ssr,created_at
        )
        SELECT ?,?,?,?,?,?,?,?,?,?
        WHERE EXISTS(SELECT 1 FROM shop_draws WHERE student_id=? AND request_id=?)
          AND NOT EXISTS(SELECT 1 FROM shop_draws WHERE student_id=? AND request_id=?)`,
      ).bind(
        studentId,
        key,
        roll.reward_kind,
        roll.rarity,
        roll.item,
        roll.coins_won,
        boxPrice,
        roll.next_pity_sr,
        roll.next_pity_ssr,
        now,
        studentId,
        firstKey,
        studentId,
        key,
      );
    });
    statements.push(
      env.DB.prepare(
        `SELECT id,request_id,reward_kind,rarity,item_id,coins_won,pity_sr,pity_ssr,created_at
        FROM shop_draws WHERE student_id=? AND request_id LIKE ? ORDER BY id ASC`,
      ).bind(studentId, `${request_id}:%`),
    );

    const batchResults = await env.DB.batch<DrawRow>(statements);
    const settledRows = batchResults[batchResults.length - 1].results.filter(
      (row) => row.request_id && slotSet.has(row.request_id),
    );
    if (settledRows.length !== TEN_DRAW_COUNT) {
      throw new ApiError(409, "星币不足");
    }

    const after = await shopState(env, studentId);
    const beforeSet = new Set<CosmeticId>(before.owned);
    const outcomes: ShopDrawOutcome[] = settledRows.map((row, idx) => {
      const isNew =
        row.reward_kind === "cosmetic" &&
        row.item_id !== null &&
        !beforeSet.has(row.item_id);
      if (isNew && row.item_id) beforeSet.add(row.item_id);
      return {
        reward_kind: row.reward_kind,
        rarity: row.rarity,
        item: row.item_id,
        coins_won: row.coins_won,
        is_new: isNew,
        pity_triggered: rolls[idx]?.pity_triggered ?? null,
      };
    });
    const highlight = pickHighlight(outcomes);
    const totalCoinsWon = outcomes.reduce((sum, o) => sum + o.coins_won, 0);
    const response: ShopDraw = {
      ...after,
      ...highlight,
      results: outcomes,
      total_coins_won: totalCoinsWon,
    };
    return json(response);
  }

  if (route === "POST /api/shop/buy") {
    const { request_id, item } = z
      .object({
        request_id: z.string().uuid(),
        item: z.enum(cosmeticIds),
      })
      .strict()
      .parse(await readJson(request));

    const existing = await env.DB.prepare(
      `SELECT id,kind,item_id,title,note,code,price,status,created_at
      FROM shop_orders WHERE student_id=? AND request_id=?`,
    )
      .bind(studentId, request_id)
      .first<OrderRow>();
    if (existing) {
      const state = await shopState(env, studentId);
      return json({
        ...state,
        order: toOrder(existing),
      } satisfies ShopOrderResponse);
    }

    const meta = cosmetics[item];
    if (meta.directPrice === null) {
      throw new ApiError(400, "SSR 传说装扮仅限盲盒抽取");
    }
    const price = meta.directPrice;
    const now = Date.now();
    const [, receipt] = await env.DB.batch<OrderRow>([
      env.DB.prepare(
        `INSERT INTO shop_orders(
          student_id,request_id,kind,item_id,title,note,code,price,status,created_at
        )
        SELECT ?,?,'cosmetic_buy',?,?,?,'',?,'fulfilled',?
        WHERE EXISTS(SELECT 1 FROM student_wallets WHERE student_id=? AND balance>=?)
          AND NOT EXISTS(SELECT 1 FROM student_cosmetics WHERE student_id=? AND item_id=?)
          AND NOT EXISTS(SELECT 1 FROM shop_orders WHERE student_id=? AND request_id=?)`,
      ).bind(
        studentId,
        request_id,
        item,
        meta.name,
        meta.slot === "theme" ? "直购主题" : "直购特效",
        price,
        now,
        studentId,
        price,
        studentId,
        item,
        studentId,
        request_id,
      ),
      env.DB.prepare(
        `SELECT id,kind,item_id,title,note,code,price,status,created_at
        FROM shop_orders WHERE student_id=? AND request_id=?`,
      ).bind(studentId, request_id),
    ]);

    const settled = receipt.results[0];
    if (!settled) {
      const state = await shopState(env, studentId);
      if (state.owned.includes(item))
        throw new ApiError(409, "已经拥有这件装扮");
      throw new ApiError(409, "星币不足");
    }
    const state = await shopState(env, studentId);
    return json({
      ...state,
      order: toOrder(settled),
    } satisfies ShopOrderResponse);
  }

  if (route === "POST /api/shop/mystery") {
    const { request_id } = z
      .object({ request_id: z.string().uuid() })
      .strict()
      .parse(await readJson(request));

    const existing = await env.DB.prepare(
      `SELECT id,kind,item_id,title,note,code,price,status,created_at
      FROM shop_orders WHERE student_id=? AND request_id=?`,
    )
      .bind(studentId, request_id)
      .first<OrderRow>();
    if (existing) {
      const state = await shopState(env, studentId);
      return json({
        ...state,
        order: toOrder(existing),
      } satisfies ShopOrderResponse);
    }

    const code = generateVoucherCode("GIFT");
    const now = Date.now();
    const [, receipt] = await env.DB.batch<OrderRow>([
      env.DB.prepare(
        `INSERT INTO shop_orders(
          student_id,request_id,kind,item_id,title,note,code,price,status,created_at
        )
        SELECT ?,?,'mystery_gift',NULL,'神秘小商品','凭兑换码找老师领取',?,?,'pending',?
        WHERE EXISTS(SELECT 1 FROM student_wallets WHERE student_id=? AND balance>=?)
          AND (SELECT COUNT(*) FROM shop_orders WHERE student_id=? AND kind='mystery_gift') < ?
          AND NOT EXISTS(SELECT 1 FROM shop_orders WHERE student_id=? AND request_id=?)`,
      ).bind(
        studentId,
        request_id,
        code,
        MYSTERY_GIFT_PRICE,
        now,
        studentId,
        MYSTERY_GIFT_PRICE,
        studentId,
        MYSTERY_PERSONAL_LIMIT,
        studentId,
        request_id,
      ),
      env.DB.prepare(
        `SELECT id,kind,item_id,title,note,code,price,status,created_at
        FROM shop_orders WHERE student_id=? AND request_id=?`,
      ).bind(studentId, request_id),
    ]);

    const settled = receipt.results[0];
    if (!settled) {
      const state = await shopState(env, studentId);
      if (state.quotas.mystery_used >= MYSTERY_PERSONAL_LIMIT) {
        throw new ApiError(409, "神秘小商品每人限兑换 1 次");
      }
      throw new ApiError(409, "星币不足");
    }
    const state = await shopState(env, studentId);
    return json({
      ...state,
      order: toOrder(settled),
    } satisfies ShopOrderResponse);
  }

  if (route === "POST /api/shop/wish") {
    const { request_id, note } = z
      .object({
        request_id: z.string().uuid(),
        note: z
          .string()
          .trim()
          .min(2, "请写下至少 2 个字的皮肤想法")
          .max(80, "心愿描述最多 80 字"),
      })
      .strict()
      .parse(await readJson(request));

    const existing = await env.DB.prepare(
      `SELECT id,kind,item_id,title,note,code,price,status,created_at
      FROM shop_orders WHERE student_id=? AND request_id=?`,
    )
      .bind(studentId, request_id)
      .first<OrderRow>();
    if (existing) {
      const state = await shopState(env, studentId);
      return json({
        ...state,
        order: toOrder(existing),
      } satisfies ShopOrderResponse);
    }

    const code = generateVoucherCode("WISH");
    const now = Date.now();
    const [, receipt] = await env.DB.batch<OrderRow>([
      env.DB.prepare(
        `INSERT INTO shop_orders(
          student_id,request_id,kind,item_id,title,note,code,price,status,created_at
        )
        SELECT ?,?,'skin_wish',NULL,'许愿新皮肤',?,?,?,'pending',?
        WHERE EXISTS(SELECT 1 FROM student_wallets WHERE student_id=? AND balance>=?)
          AND (SELECT COUNT(*) FROM shop_orders WHERE student_id=? AND kind='skin_wish') < ?
          AND (SELECT COUNT(*) FROM shop_orders o JOIN students s ON s.id=o.student_id
               WHERE o.kind='skin_wish'
                 AND COALESCE(s.class_id,'')=COALESCE((SELECT class_id FROM students WHERE id=?),'')) < ?
          AND NOT EXISTS(SELECT 1 FROM shop_orders WHERE student_id=? AND request_id=?)`,
      ).bind(
        studentId,
        request_id,
        note,
        code,
        SKIN_WISH_PRICE,
        now,
        studentId,
        SKIN_WISH_PRICE,
        studentId,
        WISH_PERSONAL_LIMIT,
        studentId,
        WISH_CLASS_LIMIT,
        studentId,
        request_id,
      ),
      env.DB.prepare(
        `SELECT id,kind,item_id,title,note,code,price,status,created_at
        FROM shop_orders WHERE student_id=? AND request_id=?`,
      ).bind(studentId, request_id),
    ]);

    const settled = receipt.results[0];
    if (!settled) {
      const state = await shopState(env, studentId);
      if (state.quotas.wish_used >= WISH_PERSONAL_LIMIT) {
        throw new ApiError(409, "许愿新皮肤每人限提交 1 次");
      }
      if (state.quotas.wish_class_used >= WISH_CLASS_LIMIT) {
        throw new ApiError(
          409,
          `本班许愿名额（${WISH_CLASS_LIMIT}/${WISH_CLASS_LIMIT}）已满`,
        );
      }
      throw new ApiError(409, "星币不足");
    }
    const state = await shopState(env, studentId);
    return json({
      ...state,
      order: toOrder(settled),
    } satisfies ShopOrderResponse);
  }

  if (route === "POST /api/shop/equip") {
    const { slot, item } = z
      .object({
        slot: z.enum(["theme", "effect", "title"]),
        item: z.union([z.enum(cosmeticIds), z.enum(titleIds)]).nullable(),
      })
      .strict()
      .parse(await readJson(request));
    if (item === null) {
      await env.DB.prepare(
        "DELETE FROM cosmetic_equipment WHERE student_id=? AND slot=?",
      )
        .bind(studentId, slot)
        .run();
    } else {
      if (slot === "title") {
        if (!(item in ladderTitles))
          throw new ApiError(400, "奖励类型不匹配");
      } else {
        if (!(item in cosmetics) || cosmetics[item as CosmeticId].slot !== slot)
          throw new ApiError(400, "奖励类型不匹配");
      }
      const result = await env.DB.prepare(
        `INSERT INTO cosmetic_equipment(student_id,slot,item_id)
        SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM student_cosmetics WHERE student_id=? AND item_id=?)
        ON CONFLICT(student_id,slot) DO UPDATE SET item_id=excluded.item_id`,
      )
        .bind(studentId, slot, item, studentId, item)
        .run();
      if (!result.meta.changes) throw new ApiError(403, "请先获得这件奖励");
    }
    return json(await shopState(env, studentId));
  }
  throw new ApiError(404, "没有找到这个商店接口");
}
