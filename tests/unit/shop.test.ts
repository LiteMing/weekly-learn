import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  boxPrice,
  cosmeticIds,
  cosmetics,
  MYSTERY_GIFT_PRICE,
  rollGachaOutcome,
  SKIN_WISH_PRICE,
  SR_PITY_LIMIT,
  SSR_PITY_LIMIT,
  TEN_DRAW_COUNT,
  tenBoxPrice,
  WEEKLY_COIN_EARN_LIMIT,
  WISH_CLASS_LIMIT,
  type ShopDraw,
  type ShopOrderResponse,
  type ShopState,
} from "../../shared/shop";
import { settleExpiredSeasons } from "../../server/ladder";
import { handleShop, studentEquipment } from "../../server/shop";
import { migrate } from "../../server/production";
import { SqliteDatabase } from "../../server/sqlite";

function post(path: string, body: unknown) {
  return new Request(`http://local${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Star coin shop (gacha + direct storefront + weekly cap + ladder titles)", () => {
  it("enforces SR+ pity at 6 draws, SSR grand pity at 18 draws, and keeps post-collection EV around 10 coins/draw", () => {
    const srRoll = rollGachaOutcome({
      owned: [],
      pitySr: SR_PITY_LIMIT - 1,
      pitySsr: 5,
      rand: () => 0.99,
    });
    expect(["SR", "SSR"]).toContain(srRoll.rarity);
    expect(srRoll.pity_triggered).toBe("sr");
    expect(srRoll.next_pity_sr).toBe(0);

    const ssrRoll = rollGachaOutcome({
      owned: [],
      pitySr: 3,
      pitySsr: SSR_PITY_LIMIT - 1,
      rand: () => 0.99,
    });
    expect(ssrRoll.rarity).toBe("SSR");
    expect(ssrRoll.reward_kind).toBe("cosmetic");
    expect(ssrRoll.item).not.toBeNull();
    expect(cosmetics[ssrRoll.item!].rarity).toBe("SSR");
    expect(ssrRoll.pity_triggered).toBe("ssr");
    expect(ssrRoll.next_pity_sr).toBe(0);
    expect(ssrRoll.next_pity_ssr).toBe(0);

    let seed = 123456789;
    const prng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    let pitySr = 0;
    let pitySsr = 0;
    let totalCoinsWon = 0;
    const draws = 6000;
    const rarityCounts = { N: 0, R: 0, SR: 0, SSR: 0 };
    for (let i = 0; i < draws; i++) {
      const r = rollGachaOutcome({
        owned: cosmeticIds,
        pitySr,
        pitySsr,
        rand: prng,
      });
      pitySr = r.next_pity_sr;
      pitySsr = r.next_pity_ssr;
      rarityCounts[r.rarity]++;
      totalCoinsWon += r.coins_won;
    }
    const avgReturn = totalCoinsWon / draws;
    expect(avgReturn).toBeGreaterThan(8);
    expect(avgReturn).toBeLessThan(13);
    expect(rarityCounts.SSR).toBeGreaterThan(300);
    expect(rarityCounts.SR).toBeGreaterThan(900);
  });

  it("migrates legacy cosmetic_draws, equipment, and backfills historical ladder tier titles", async () => {
    const db = new SqliteDatabase(":memory:");
    try {
      for (const file of readdirSync("migrations").sort()) {
        if (file < "0018_shop_gacha.sql")
          db.native.exec(readFileSync(join("migrations", file), "utf8"));
      }
      db.native.exec(`
        INSERT INTO students(id,alias,pin_hash,salt) VALUES ('01','测试','h','s');
        INSERT INTO student_wallet_entries(student_id,kind,source_key,amount,created_at)
        VALUES ('01','preview_credit','init',100,1000);
        INSERT INTO cosmetic_draws(student_id,request_id,item_id,price,created_at)
        VALUES ('01','legacy-req-1','theme-sky',30,1001);
        INSERT INTO cosmetic_equipment(student_id,slot,item_id)
        VALUES ('01','theme','theme-sky');
        INSERT INTO ladder_seasons(id,starts_at,ends_at,bank_content,settled_at)
        VALUES ('2026-11-02',1,2,'{}',2);
        INSERT INTO ladder_rewards(season_id,student_id,rank,rating,points,created_at)
        VALUES ('2026-11-02','01',2,620,60,1002);
      `);
      db.native.exec(readFileSync("migrations/0018_shop_gacha.sql", "utf8"));
      const env = { DB: db.asD1() };

      const res = await handleShop(
        new Request("http://local/api/shop"),
        env,
        "01",
        "GET /api/shop",
      );
      const state = (await res.json()) as ShopState;
      expect(state.wallet.balance).toBe(130);
      expect(state.owned).toEqual(["theme-sky"]);
      expect(state.titles).toEqual(["title-gold"]);
      expect(state.equipped).toEqual({
        theme: "theme-sky",
        effect: null,
        title: null,
      });
      expect(await studentEquipment(env, "01")).toEqual({
        theme: "theme-sky",
        effect: null,
        title: null,
      });
    } finally {
      db.close();
    }
  });

  it("settles draws atomically with idempotency, coin prizes, pity tracking, and equipment gating", async () => {
    const db = new SqliteDatabase(":memory:");
    try {
      migrate(db, resolve("migrations"));
      db.native.exec(`
        INSERT INTO students(id,alias,pin_hash,salt) VALUES ('02','测试2','h','s');
        INSERT INTO student_wallet_entries(student_id,kind,source_key,amount,created_at)
        VALUES ('02','preview_credit','seed',900,1000);
      `);
      const env = { DB: db.asD1() };

      await expect(
        handleShop(
          post("/api/shop/equip", { slot: "theme", item: "theme-aurora" }),
          env,
          "02",
          "POST /api/shop/equip",
        ),
      ).rejects.toMatchObject({ status: 403 });

      const reqId = "11111111-1111-4111-8111-111111111111";
      const first = (await (
        await handleShop(
          post("/api/shop/draw", { request_id: reqId }),
          env,
          "02",
          "POST /api/shop/draw",
        )
      ).json()) as ShopDraw;
      expect(first.results).toHaveLength(1);
      expect(first.total_coins_won).toBe(first.coins_won);
      const replay = (await (
        await handleShop(
          post("/api/shop/draw", { request_id: reqId }),
          env,
          "02",
          "POST /api/shop/draw",
        )
      ).json()) as ShopDraw;
      expect(replay.wallet.balance).toBe(first.wallet.balance);
      expect(replay.reward_kind).toBe(first.reward_kind);
      expect(replay.item).toBe(first.item);
      expect(replay.coins_won).toBe(first.coins_won);
      expect(replay.total_coins_won).toBe(first.total_coins_won);
      expect(replay.results).toHaveLength(1);
      expect(replay.total_draws).toBe(1);

      let lastState: ShopState = replay;
      let sawCoins = replay.reward_kind === "coins";
      let sawCosmetic = replay.reward_kind === "cosmetic";
      for (let i = 2; i <= 20; i++) {
        const id = `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`;
        const draw = (await (
          await handleShop(
            post("/api/shop/draw", { request_id: id }),
            env,
            "02",
            "POST /api/shop/draw",
          )
        ).json()) as ShopDraw;
        if (draw.reward_kind === "coins") sawCoins = true;
        if (draw.reward_kind === "cosmetic") sawCosmetic = true;
        lastState = draw;
      }
      expect(lastState.total_draws).toBe(20);
      expect(sawCoins).toBe(true);
      expect(sawCosmetic).toBe(true);
      expect(lastState.owned.length).toBeGreaterThan(0);

      const ownedItem = lastState.owned[0];
      const equipped = (await (
        await handleShop(
          post("/api/shop/equip", {
            slot: cosmetics[ownedItem].slot,
            item: ownedItem,
          }),
          env,
          "02",
          "POST /api/shop/equip",
        )
      ).json()) as ShopState;
      expect(equipped.equipped[cosmetics[ownedItem].slot]).toBe(ownedItem);
    } finally {
      db.close();
    }
  });

  it("supports atomic & idempotent 10-pull draws with zero duplicate cosmetics and balance guard", async () => {
    const db = new SqliteDatabase(":memory:");
    try {
      migrate(db, resolve("migrations"));
      expect(TEN_DRAW_COUNT).toBe(10);
      expect(tenBoxPrice).toBe(300);

      db.native.exec(`
        INSERT INTO students(id,alias,pin_hash,salt) VALUES
          ('ten-low','余额不足','h','s'),
          ('ten-ok','十连测试','h','s');
        INSERT INTO student_wallet_entries(student_id,kind,source_key,amount,created_at) VALUES
          ('ten-low','preview_credit','seed',290,1000),
          ('ten-ok','preview_credit','seed',300,1000);
      `);
      const env = { DB: db.asD1() };

      // Balance < 300 must reject with zero partial inserts.
      await expect(
        handleShop(
          post("/api/shop/draw", {
            request_id: "44444444-4444-4444-8444-444444444441",
            count: 10,
          }),
          env,
          "ten-low",
          "POST /api/shop/draw",
        ),
      ).rejects.toMatchObject({ status: 409, message: "星币不足" });
      const lowDraws = (
        db.native
          .prepare("SELECT COUNT(*) n FROM shop_draws WHERE student_id='ten-low'")
          .get() as { n: number }
      ).n;
      expect(lowDraws).toBe(0);
      const lowBal = (
        db.native
          .prepare("SELECT balance FROM student_wallets WHERE student_id='ten-low'")
          .get() as { balance: number }
      ).balance;
      expect(lowBal).toBe(290);

      // Exact 300 coins succeeds atomically for a 10-pull.
      const tenReqId = "44444444-4444-4444-8444-444444444442";
      const ten = (await (
        await handleShop(
          post("/api/shop/draw", { request_id: tenReqId, count: 10 }),
          env,
          "ten-ok",
          "POST /api/shop/draw",
        )
      ).json()) as ShopDraw;
      expect(ten.results).toHaveLength(10);
      expect(ten.total_draws).toBe(10);
      const sumCoins = ten.results.reduce((s, r) => s + r.coins_won, 0);
      expect(ten.total_coins_won).toBe(sumCoins);
      expect(ten.wallet.balance).toBe(300 - tenBoxPrice + sumCoins);

      // 6-draw SR+ pity guarantees at least one SR or SSR inside any 10-pull.
      expect(
        ten.results.some((r) => r.rarity === "SR" || r.rarity === "SSR"),
      ).toBe(true);

      // No duplicate cosmetic items rolled within the same 10-pull.
      const rolledItems = ten.results
        .filter((r) => r.reward_kind === "cosmetic" && r.item !== null)
        .map((r) => r.item!);
      expect(new Set(rolledItems).size).toBe(rolledItems.length);
      expect(ten.owned.length).toBe(rolledItems.length);

      // Idempotent replay with the same request_id returns identical results without re-charging.
      const replay = (await (
        await handleShop(
          post("/api/shop/draw", { request_id: tenReqId, count: 10 }),
          env,
          "ten-ok",
          "POST /api/shop/draw",
        )
      ).json()) as ShopDraw;
      expect(replay.wallet.balance).toBe(ten.wallet.balance);
      expect(replay.total_draws).toBe(10);
      expect(replay.total_coins_won).toBe(ten.total_coins_won);
      expect(replay.results).toHaveLength(10);
      expect(replay.results.map((r) => [r.rarity, r.item, r.coins_won])).toEqual(
        ten.results.map((r) => [r.rarity, r.item, r.coins_won]),
      );
    } finally {
      db.close();
    }
  });

  it("enforces mystery gift (100 coins, 1/person) and skin wish (500 coins, 1/person, 3/class)", async () => {
    const db = new SqliteDatabase(":memory:");
    try {
      migrate(db, resolve("migrations"));
      expect(MYSTERY_GIFT_PRICE).toBe(100);
      expect(SKIN_WISH_PRICE).toBe(500);
      expect(WISH_CLASS_LIMIT).toBe(3);

      db.native.exec(`
        INSERT INTO classes(id,name) VALUES ('class-1','七年一班'),('class-2','七年二班');
        INSERT INTO students(id,alias,pin_hash,salt,class_id) VALUES
          ('c1-a','一班甲','h','s','class-1'),
          ('c1-b','一班乙','h','s','class-1'),
          ('c1-c','一班丙','h','s','class-1'),
          ('c1-d','一班丁','h','s','class-1'),
          ('c2-a','二班甲','h','s','class-2');
        INSERT INTO student_wallet_entries(student_id,kind,source_key,amount,created_at) VALUES
          ('c1-a','preview_credit','seed',1500,1000),
          ('c1-b','preview_credit','seed',1500,1000),
          ('c1-c','preview_credit','seed',1500,1000),
          ('c1-d','preview_credit','seed',1500,1000),
          ('c2-a','preview_credit','seed',1500,1000);
      `);
      const env = { DB: db.asD1() };

      // SSR cannot be directly bought.
      await expect(
        handleShop(
          post("/api/shop/buy", {
            request_id: "22222222-2222-4222-8222-222222222221",
            item: "theme-aurora",
          }),
          env,
          "c1-a",
          "POST /api/shop/buy",
        ),
      ).rejects.toMatchObject({ status: 400 });

      // Direct buy non-SSR SR theme (180 coins).
      const bought = (await (
        await handleShop(
          post("/api/shop/buy", {
            request_id: "22222222-2222-4222-8222-222222222222",
            item: "theme-sakura",
          }),
          env,
          "c1-a",
          "POST /api/shop/buy",
        )
      ).json()) as ShopOrderResponse;
      expect(bought.owned).toContain("theme-sakura");
      expect(bought.wallet.balance).toBe(1500 - 180);

      // Mystery gift: 100 coins, personal limit 1.
      const mystery = (await (
        await handleShop(
          post("/api/shop/mystery", {
            request_id: "22222222-2222-4222-8222-222222222224",
          }),
          env,
          "c1-a",
          "POST /api/shop/mystery",
        )
      ).json()) as ShopOrderResponse;
      expect(mystery.order.kind).toBe("mystery_gift");
      expect(mystery.order.code).toMatch(/^GIFT-[A-Z0-9]{4}$/);
      expect(mystery.wallet.balance).toBe(1500 - 180 - 100);
      expect(mystery.quotas.mystery_used).toBe(1);

      // Second mystery gift for same student is rejected.
      await expect(
        handleShop(
          post("/api/shop/mystery", {
            request_id: "22222222-2222-4222-8222-222222222225",
          }),
          env,
          "c1-a",
          "POST /api/shop/mystery",
        ),
      ).rejects.toMatchObject({ status: 409, message: "神秘小商品每人限兑换 1 次" });

      // Skin wish #1 by c1-a (500 coins).
      const wish1 = (await (
        await handleShop(
          post("/api/shop/wish", {
            request_id: "22222222-2222-4222-8222-222222222226",
            note: "想要一套深海蓝鲸主题皮肤",
          }),
          env,
          "c1-a",
          "POST /api/shop/wish",
        )
      ).json()) as ShopOrderResponse;
      expect(wish1.order.code).toMatch(/^WISH-[A-Z0-9]{4}$/);
      expect(wish1.wallet.balance).toBe(1500 - 180 - 100 - 500);
      expect(wish1.quotas.wish_used).toBe(1);
      expect(wish1.quotas.wish_class_used).toBe(1);

      // Same student cannot submit a second wish.
      await expect(
        handleShop(
          post("/api/shop/wish", {
            request_id: "22222222-2222-4222-8222-222222222227",
            note: "再许一个像素风皮肤",
          }),
          env,
          "c1-a",
          "POST /api/shop/wish",
        ),
      ).rejects.toMatchObject({ status: 409, message: "许愿新皮肤每人限提交 1 次" });

      // Classmates c1-b and c1-c fill the remaining 2 class slots (total 3/3).
      await handleShop(
        post("/api/shop/wish", {
          request_id: "22222222-2222-4222-8222-222222222228",
          note: "冰雪结晶特效",
        }),
        env,
        "c1-b",
        "POST /api/shop/wish",
      );
      const wish3 = (await (
        await handleShop(
          post("/api/shop/wish", {
            request_id: "22222222-2222-4222-8222-222222222229",
            note: "热带雨林主题",
          }),
          env,
          "c1-c",
          "POST /api/shop/wish",
        )
      ).json()) as ShopOrderResponse;
      expect(wish3.quotas.wish_class_used).toBe(3);

      // 4th student in class-1 is blocked by the class-wide 3/3 cap.
      await expect(
        handleShop(
          post("/api/shop/wish", {
            request_id: "22222222-2222-4222-8222-222222222230",
            note: "星空骑士主题",
          }),
          env,
          "c1-d",
          "POST /api/shop/wish",
        ),
      ).rejects.toMatchObject({ status: 409, message: "本班许愿名额（3/3）已满" });

      // A student in class-2 has an independent class quota of 3 and succeeds!
      const class2Wish = (await (
        await handleShop(
          post("/api/shop/wish", {
            request_id: "22222222-2222-4222-8222-222222222231",
            note: "二班专属太空主题",
          }),
          env,
          "c2-a",
          "POST /api/shop/wish",
        )
      ).json()) as ShopOrderResponse;
      expect(class2Wish.quotas.wish_class_used).toBe(1);
    } finally {
      db.close();
    }
  });

  it("caps weekly learning star-coin earnings at 200 per Beijing Mon-Sun week without capping gacha prizes", async () => {
    const db = new SqliteDatabase(":memory:");
    try {
      migrate(db, resolve("migrations"));
      expect(WEEKLY_COIN_EARN_LIMIT).toBe(200);

      // Verify Beijing Mon-Sun week boundary mapping in SQLite across all 7 days + rollover.
      const weekKey = (iso: string) =>
        (
          db.native
            .prepare(
              "SELECT date(? / 1000, 'unixepoch', '+8 hours', '+1 day', 'weekday 1', '-7 days') AS w",
            )
            .get(Date.parse(iso)) as { w: string }
        ).w;
      expect(weekKey("2026-11-16T00:00:00+08:00")).toBe("2026-11-16"); // Mon
      expect(weekKey("2026-11-17T12:00:00+08:00")).toBe("2026-11-16"); // Tue
      expect(weekKey("2026-11-22T23:59:59+08:00")).toBe("2026-11-16"); // Sun 23:59:59
      expect(weekKey("2026-11-23T00:00:00+08:00")).toBe("2026-11-23"); // Next Mon

      const monTs = Date.parse("2026-11-16T09:00:00+08:00");
      const tueTs = Date.parse("2026-11-17T09:00:00+08:00");
      const nextMonTs = Date.parse("2026-11-23T09:00:00+08:00");

      db.native.exec(`
        INSERT INTO students(id,alias,pin_hash,salt) VALUES ('cap1','限额测试','h','s');
        INSERT INTO ladder_seasons(id,starts_at,ends_at,bank_content,settled_at) VALUES
          ('2026-11-09',1,2,'{}',2),
          ('2026-11-16',3,4,'{}',NULL);
      `);

      // 1) Ladder season settlement on Monday: +120 coins (120/200)
      db.native
        .prepare(
          "INSERT INTO ladder_rewards(season_id,student_id,rank,rating,points,created_at) VALUES ('2026-11-09','cap1',1,2200,120,?)",
        )
        .run(monTs);

      // 2) Add another 70 learning coins in the same week via wallet trigger path -> 190/200
      db.native
        .prepare(
          "INSERT INTO student_wallet_entries(student_id,kind,source_key,amount,created_at) VALUES ('cap1','weekly_perfect','w1',50,?)",
        )
        .run(monTs + 1000);
      db.native
        .prepare(
          "INSERT INTO student_wallet_entries(student_id,kind,source_key,amount,created_at) VALUES ('cap1','ladder_first_win','2026-11-16',20,?)",
        )
        .run(monTs + 2000);

      // 3) On Tuesday (still same Beijing week), answer a ranked ladder ticket correctly:
      //    normally +20 first_win + +1 correct = +21, but remaining cap is 10 -> clamped to +10 (total 200)!
      db.native
        .prepare(
          `INSERT INTO ladder_tickets(id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at,abandoned)
           VALUES ('t1','cap1','2026-11-16','q1','core','ranked','2026-11-17','{}',?,?,0)`,
        )
        .run(tueTs - 5000, tueTs + 60000);
      db.native
        .prepare(
          "UPDATE ladder_tickets SET submitted_at=?,correct=1,score=10 WHERE id='t1'",
        )
        .run(tueTs);

      // Another correct answer on Tuesday should award 0 (already at 200/200) without error.
      db.native
        .prepare(
          `INSERT INTO ladder_tickets(id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at,abandoned)
           VALUES ('t2','cap1','2026-11-16','q2','core','ranked','2026-11-17','{}',?,?,0)`,
        )
        .run(tueTs + 1000, tueTs + 60000);
      db.native
        .prepare(
          "UPDATE ladder_tickets SET submitted_at=?,correct=1,score=10 WHERE id='t2'",
        )
        .run(tueTs + 2000);

      const balAtCap = (
        db.native
          .prepare("SELECT balance FROM student_wallets WHERE student_id='cap1'")
          .get() as { balance: number }
      ).balance;
      expect(balAtCap).toBe(200);

      // 4) Gacha coin prize is NOT capped even when weekly learning cap is full.
      db.native
        .prepare(
          `INSERT INTO shop_draws(student_id,request_id,reward_kind,rarity,item_id,coins_won,price,pity_sr,pity_ssr,created_at)
           VALUES ('cap1','33333333-3333-4333-8333-333333333331','coins','SSR',NULL,45,30,0,0,?)`,
        )
        .run(tueTs + 3000);
      const balAfterGacha = (
        db.native
          .prepare("SELECT balance FROM student_wallets WHERE student_id='cap1'")
          .get() as { balance: number }
      ).balance;
      expect(balAfterGacha).toBe(200 - 30 + 45);

      // 5) Next Monday resets the cap: ranked win awards full +20 first_win + +1 correct = +21!
      db.native
        .prepare(
          `INSERT INTO ladder_tickets(id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at,abandoned)
           VALUES ('t3','cap1','2026-11-16','q3','core','ranked','2026-11-23','{}',?,?,0)`,
        )
        .run(nextMonTs - 5000, nextMonTs + 60000);
      db.native
        .prepare(
          "UPDATE ladder_tickets SET submitted_at=?,correct=1,score=10 WHERE id='t3'",
        )
        .run(nextMonTs);
      const balNextWeek = (
        db.native
          .prepare("SELECT balance FROM student_wallets WHERE student_id='cap1'")
          .get() as { balance: number }
      ).balance;
      expect(balNextWeek).toBe(215 + 21);
    } finally {
      db.close();
    }
  });

  it("settles expired ladder seasons by tier, granting tier star coins and equippable tier titles", async () => {
    const db = new SqliteDatabase(":memory:");
    try {
      migrate(db, resolve("migrations"));
      const now = Date.now();
      const seasonStart = now - 8 * 86400000;
      const seasonEnd = now - 60000;

      db.native.exec(`
        INSERT INTO students(id,alias,pin_hash,salt) VALUES
          ('s-bronze','青铜号','h','s'),
          ('s-gold','黄金号','h','s'),
          ('s-legend','传说号','h','s'),
          ('s-zero','零分号','h','s');
      `);
      db.native
        .prepare(
          "INSERT INTO ladder_seasons(id,starts_at,ends_at,bank_content) VALUES ('2026-11-09',?,?,'{}')",
        )
        .run(seasonStart, seasonEnd);

      const seedScore = (id: string, score: number) => {
        db.native
          .prepare(
            "INSERT INTO ladder_entries(id,season_id,student_id,cohort,active,joined_at) VALUES (?,'2026-11-09',?,'real',1,?)",
          )
          .run(`e-${id}`, id, seasonStart);
        let left = score;
        let idx = 0;
        while (left > 0) {
          const chunk = Math.min(35, left);
          left -= chunk;
          idx++;
          db.native
            .prepare(
              `INSERT INTO ladder_tickets(id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at,submitted_at,abandoned,correct,score)
               VALUES (?,'${id}','2026-11-09','q1','core','ranked','2026-11-10','{}',?,?,?,0,1,?)`,
            )
            .run(`tk-${id}-${idx}`, seasonStart + idx * 1000, seasonEnd, seasonStart + idx * 1000 + 500, chunk);
        }
      };

      seedScore("s-bronze", 150);
      seedScore("s-gold", 520);
      seedScore("s-legend", 2100);
      seedScore("s-zero", 0);

      const env = { DB: db.asD1() };
      await settleExpiredSeasons(env, now);

      const rewards = db.native
        .prepare(
          "SELECT student_id,rating,points FROM ladder_rewards ORDER BY rating DESC",
        )
        .all() as { student_id: string; rating: number; points: number }[];
      expect(rewards).toEqual([
        { student_id: "s-legend", rating: 2100, points: 120 },
        { student_id: "s-gold", rating: 520, points: 60 },
        { student_id: "s-bronze", rating: 150, points: 20 },
      ]);

      const goldState = (await (
        await handleShop(
          new Request("http://local/api/shop"),
          env,
          "s-gold",
          "GET /api/shop",
        )
      ).json()) as ShopState;
      expect(goldState.wallet.balance).toBe(60);
      expect(goldState.titles).toEqual(["title-gold"]);
      expect(goldState.weekly_earnings).toEqual({ earned: 60, limit: 200 });

      const zeroState = (await (
        await handleShop(
          new Request("http://local/api/shop"),
          env,
          "s-zero",
          "GET /api/shop",
        )
      ).json()) as ShopState;
      expect(zeroState.wallet.balance).toBe(0);
      expect(zeroState.titles).toEqual([]);

      // Cannot equip an unlocked-by-someone-else title.
      await expect(
        handleShop(
          post("/api/shop/equip", { slot: "title", item: "title-legend" }),
          env,
          "s-gold",
          "POST /api/shop/equip",
        ),
      ).rejects.toMatchObject({ status: 403 });

      // Equip earned title and verify persistence + unequip.
      const equipped = (await (
        await handleShop(
          post("/api/shop/equip", { slot: "title", item: "title-gold" }),
          env,
          "s-gold",
          "POST /api/shop/equip",
        )
      ).json()) as ShopState;
      expect(equipped.equipped.title).toBe("title-gold");
      expect(await studentEquipment(env, "s-gold")).toEqual({
        theme: null,
        effect: null,
        title: "title-gold",
      });

      const unequipped = (await (
        await handleShop(
          post("/api/shop/equip", { slot: "title", item: null }),
          env,
          "s-gold",
          "POST /api/shop/equip",
        )
      ).json()) as ShopState;
      expect(unequipped.equipped.title).toBeNull();
    } finally {
      db.close();
    }
  });
});
