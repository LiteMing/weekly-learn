import { expect, test, type Page } from "@playwright/test";

test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
    ignoreDefaultArgs: ["--hide-scrollbars"],
  },
});

async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("学号", { exact: true }).fill("900000");
  await page.getByLabel("学习口令", { exact: true }).fill("900000");
  await page.getByRole("button", { name: "进入本周学习", exact: true }).click();
  await expect(page.locator(".exercise-page")).toBeVisible();
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)!.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    return {
      header: box(".header-inner"),
      brand: box(".brand"),
      nav: box(".student-navigation"),
    };
  });
}

async function unchanged(
  page: Page,
  baseline: Awaited<ReturnType<typeof geometry>>,
) {
  const current = await geometry(page);
  for (const key of ["header", "brand", "nav"] as const)
    for (const dimension of ["x", "y", "width", "height"] as const)
      expect(
        Math.abs(current[key][dimension] - baseline[key][dimension]),
        `${key}.${dimension}`,
      ).toBeLessThan(0.5);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

test.describe("classic desktop scrollbars", () => {
  test.use({
    viewport: { width: 1280, height: 900 },
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-stable-desktop" },
  });

  test("header and navigation stay still across short, long, loading and modal pages", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await login(page);
    // Force classic scrollbar geometry so overlay scrollbars cannot hide a regression.
    await page.addStyleTag({
      content: "html::-webkit-scrollbar { width: 17px; height: 17px; }",
    });
    const baseline = await geometry(page);
    expect(
      await page.evaluate(
        () => document.documentElement.getBoundingClientRect().width,
      ),
    ).toBeLessThan(1280);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/review/summary", async (route) => {
      await held;
      await route.continue();
    });
    const navigation = page.getByRole("navigation", {
      name: "主导航",
      exact: true,
    });
    try {
      await navigation
        .getByRole("link", { name: "学习回顾", exact: true })
        .click();
      await expect(page.locator(".loading-state")).toBeVisible();
      await unchanged(page, baseline);
    } finally {
      release();
    }
    await expect(page.locator(".history-page")).toBeVisible();
    await page.unroute("**/api/review/summary");
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBeGreaterThan(900);
    await unchanged(page, baseline);
    for (const [name, selector] of [
      ["学习专栏", ".column-catalog"],
      [/本周学习/, ".exercise-page"],
      ["刷题天梯", ".ladder-page"],
      ["学习回顾", ".history-page"],
    ]) {
      await navigation.getByRole("link", { name, exact: true }).click();
      await expect(page.locator(selector)).toBeVisible();
      await unchanged(page, baseline);
      const content = await page.locator("main").boundingBox();
      expect(content!.x).toBeCloseTo(baseline.header.x, 1);
      expect(content!.width).toBe(baseline.header.width);
    }
    await page.getByRole("link", { name: /^学习日历/ }).click();
    await expect(page.locator(".calendar-page")).toBeVisible();
    await unchanged(page, baseline);
    await navigation
      .getByRole("link", { name: "刷题天梯", exact: true })
      .click();
    await expect(page.locator(".ladder-page")).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 700 });
    const modalBaseline = await geometry(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBeGreaterThan(700);
    await page.getByRole("button", { name: "看榜单", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await unchanged(page, modalBaseline);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await unchanged(page, modalBaseline);
    await page.screenshot({ path: "artifacts/layout-stable-desktop.png" });
    expect(errors).toEqual([]);
  });
});

test.describe("mobile overlay scrollbars", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-stable-mobile" },
  });

  test("student pages share one alignment on a phone without a scrollbar-sized blank edge", async ({
    page,
  }) => {
    await login(page);
    const navigation = page.getByRole("navigation", {
      name: "主导航",
      exact: true,
    });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const baseline = await geometry(page);
      for (const [name, selector] of [
        ["学习专栏", ".column-catalog"],
        ["刷题天梯", ".ladder-page"],
        ["学习回顾", ".history-page"],
        [/本周学习/, ".exercise-page"],
      ]) {
        await navigation.getByRole("link", { name, exact: true }).click();
        await expect(page.locator(selector)).toBeVisible();
        await unchanged(page, baseline);
        expect(
          await page.evaluate(
            () => document.documentElement.getBoundingClientRect().width,
          ),
        ).toBe(width);
        const main = await page.locator("main").boundingBox();
        expect(main!.x).toBe(0);
        expect(main!.width).toBe(width);
        expect(
          await page
            .locator("main")
            .evaluate((el) => getComputedStyle(el).paddingLeft),
        ).toBe("14px");
      }
      await page.screenshot({
        path: `artifacts/layout-stable-mobile-${width}.png`,
      });
    }
  });
});
