import { expect, test, type Page } from "@playwright/test";

test.use({
  viewport: { width: 390, height: 844 },
  extraHTTPHeaders: { "cf-connecting-ip": "e2e-bottom-navigation" },
});

async function selected(page: Page, id: string) {
  const nav = page.getByRole("navigation", { name: "主导航", exact: true });
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  const current = nav.getByTestId(`learning-step-${id}`);
  await expect(current).toHaveAttribute("aria-current", "page");
  await expect(current).toHaveCSS("background-color", "rgb(15, 118, 110)");
  await expect(current).toHaveCSS("color", "rgb(255, 255, 255)");
  for (const item of await nav.locator(".path-step:not([aria-current])").all())
    await expect(item).toHaveCSS("background-color", "rgb(255, 255, 255)");
}

test("four bottom tabs fit the viewport, keep the last answer clear and follow pages and history", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.locator(".student-navigation")).toHaveCount(0);
  await page.getByLabel("学号", { exact: true }).fill("111111");
  await page.getByLabel("学习口令", { exact: true }).fill("111111");
  await page.getByRole("button", { name: "进入本周学习", exact: true }).click();
  await expect(page).toHaveURL(/\/memory$/);
  await expect(page.getByTestId("memory-card")).toBeVisible();
  await expect(page.locator(".site-header nav")).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "主导航", exact: true });
  await expect(nav.getByRole("link")).toHaveText([
    "本周学习",
    "刷题天梯",
    "学习回顾",
    "学习专栏",
  ]);
  await selected(page, "week");
  await expect(nav.locator(".path-arrow")).toHaveCount(2);
  await page
    .getByRole("navigation", { name: "本周关卡" })
    .getByRole("link", { name: /词块与填空/ })
    .click();
  for (const [width, height] of [
    [320, 520],
    [390, 844],
    [1280, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(nav).toBeInViewport();
    const bounds = await nav.boundingBox();
    expect(bounds!.y + bounds!.height).toBe(height);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    for (const item of await nav.getByRole("link").all()) {
      const itemBounds = await item.boundingBox();
      expect(itemBounds!.height).toBeGreaterThanOrEqual(44);
      expect(itemBounds!.width).toBeGreaterThanOrEqual(44);
    }
    const tabs = await nav.locator(".path-step").all();
    for (const [index, triangle] of (
      await nav.locator(".path-arrow").all()
    ).entries()) {
      await expect(triangle).toBeVisible();
      const bounds = await triangle.boundingBox();
      const before = await tabs[index].boundingBox();
      const after = await tabs[index + 1].boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(before!.x + before!.width);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(after!.x);
    }
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const lastOption = page
      .getByRole("group", { name: "答案选项" })
      .getByRole("button")
      .last();
    await expect(lastOption).toBeInViewport();
    const optionBounds = await lastOption.boundingBox();
    const fixedBounds = await nav.boundingBox();
    expect(optionBounds!.y + optionBounds!.height).toBeLessThanOrEqual(
      fixedBounds!.y,
    );
    await page.screenshot({
      path: `artifacts/bottom-navigation-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await nav.getByRole("link", { name: "学习专栏", exact: true }).click();
  await expect(page).toHaveURL(/\/columns$/);
  await selected(page, "columns");
  await page.screenshot({ path: "artifacts/bottom-navigation-columns.png" });
  await page
    .locator(".column-catalog-item")
    .filter({ hasText: "英语起步" })
    .click();
  await expect(page).toHaveURL(/\/columns\/.+\/lessons\//);
  await selected(page, "columns");
  await nav.getByRole("link", { name: "本周学习", exact: true }).click();
  await expect(page).toHaveURL(/\/memory$/);
  await selected(page, "week");
  await nav.getByRole("link", { name: "刷题天梯", exact: true }).click();
  await expect(page.getByTestId("rank-shortcut")).toBeVisible();
  await selected(page, "ladder");
  await page.screenshot({ path: "artifacts/bottom-navigation-ladder.png" });
  await nav.getByRole("link", { name: "学习回顾", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "学习回顾", exact: true }),
  ).toBeVisible();
  await selected(page, "review");
  await page.screenshot({ path: "artifacts/bottom-navigation-review.png" });
  await page.goBack();
  await expect(page).toHaveURL(/\/ladder$/);
  await selected(page, "ladder");
  await page.reload();
  await selected(page, "ladder");
  for (const [path, id] of [
    ["/memory", "week"],
    ["/learn/2", "week"],
    ["/writing", "week"],
    ["/calendar", "review"],
    ["/review", "review"],
  ]) {
    await page.goto(path);
    await selected(page, id);
  }
  await page.getByRole("button", { name: "退出登录", exact: true }).click();
  await expect(page.locator(".student-navigation")).toHaveCount(0);
  expect(errors).toEqual([]);
});
