import { expect, test } from "@playwright/test";
import {
  boxPrice,
  cosmetics,
  type CosmeticId,
  type ShopDraw,
  type ShopState,
} from "../../shared/shop";
import type { LadderTicket } from "../../shared/ladder";
import bank from "../../content/ladder-bank.json" with { type: "json" };

test.skip(
  Boolean(process.env.VPS_BASE_URL) || process.env.VPS_TEST_SHOP_CREDIT !== "1",
  "requires the funded local shop fixture",
);

test("opens gacha boxes with pity, recovers a lost draw response, and equips rewards for practice", async ({
  page,
}) => {
  const request = page.request;
  expect((await request.post("/api/auth/demo", { data: {} })).ok()).toBe(true);
  const starting: ShopState = await (await request.get("/api/shop")).json();
  const rejected = await request.post("/api/shop/equip", {
    data: { slot: "theme", item: "theme-sky" },
  });
  expect(rejected.status()).toBe(403);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/ladder");
  const wallet = page.getByRole("button", { name: /星币余额/ });
  await wallet.click();
  const dialog = page.getByRole("dialog", { name: "星币商店" });
  const draw = dialog.getByRole("button", {
    name: new RegExp(`${boxPrice} 星币`),
  });
  await expect(draw).toBeInViewport();
  const observedWidth = await dialog.evaluate((node) => ({
    scroll: node.scrollWidth,
    width: node.clientWidth,
  }));
  expect(observedWidth.scroll).toBeLessThanOrEqual(observedWidth.width);

  // Preview any item right in the pool before owning it.
  await dialog.getByRole("button", { name: /极光星穹/ }).click();
  await expect(dialog.getByLabel("极光星穹主题预览")).toBeVisible();
  await dialog.getByRole("button", { name: /返回盲盒/ }).click();

  // Recover a lost draw response idempotently.
  await page.route(
    "**/api/shop/draw",
    async (route) => {
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await draw.click();
  const retry = dialog.getByRole("button", { name: "重试抽取" });
  await expect(retry).toBeVisible();
  const firstResponse = page.waitForResponse((r) =>
    r.url().endsWith("/api/shop/draw"),
  );
  await retry.click();
  const firstResult: ShopDraw = await (await firstResponse).json();
  expect(firstResult.total_draws).toBe(1);
  expect(firstResult.wallet.balance).toBe(
    starting.wallet.balance - boxPrice + firstResult.coins_won,
  );

  // Draw until at least one theme or effect cosmetic is owned (bounded by 18-draw SSR pity).
  let latest: ShopDraw = firstResult;
  while (latest.owned.length === 0 && latest.total_draws < 18) {
    const response = page.waitForResponse((r) =>
      r.url().endsWith("/api/shop/draw"),
    );
    await draw.click();
    latest = await (await response).json();
  }
  expect(latest.owned.length).toBeGreaterThan(0);

  // Preview and verify upgraded answer effects in pool & bag.
  await dialog.getByRole("button", { name: /星光四溅/ }).click();
  await expect(dialog.locator(".cosmetic-effect i").first()).toHaveCSS(
    "animation-name",
    "none",
  );

  // Equip the first owned cosmetic in Bag and confirm persistence.
  const ownedId: CosmeticId = latest.owned[0];
  const ownedSlot = cosmetics[ownedId].slot;
  await page.getByRole("button", { name: "背包", exact: true }).click();
  const bag = page.getByRole("dialog", { name: "我的背包" });
  const tile = bag.getByRole("button", {
    name: new RegExp(cosmetics[ownedId].name),
  });
  await tile.click();
  await bag.getByRole("button", { name: "装备", exact: true }).click();
  const attr = ownedSlot === "theme" ? "data-theme" : "data-answer-effect";
  await expect(page.locator(".app-root")).toHaveAttribute(attr, ownedId);
  await page.reload();
  await expect(page.locator(".app-root")).toHaveAttribute(attr, ownedId);

  const current: LadderTicket = await (
    await request.post("/api/ladder/next", { data: { pool: "core" } })
  ).json();
  await page.reload();
  const answer = bank.questions.find(
    (q) => q.id === current.question.id,
  )?.answer;
  expect(typeof answer).toBe("string");
  await page
    .locator(".option")
    .filter({ has: page.getByText(answer as string, { exact: true }) })
    .click();

  await wallet.click();
  await page.getByRole("button", { name: "星币明细", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "星币明细" }).getByText("盲盒抽取"),
  ).toHaveCount(latest.total_draws);
});
