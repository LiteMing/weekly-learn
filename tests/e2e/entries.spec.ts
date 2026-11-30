import { expect, test, type Page } from "@playwright/test";

test.use({
  viewport: { width: 390, height: 844 },
  extraHTTPHeaders: { "cf-connecting-ip": "e2e-separated-entry" },
});

async function studentOnly(page: Page) {
  await expect(page.locator(".student-navigation")).toHaveCount(0);
  await expect(page.getByLabel("学号", { exact: true })).toBeVisible();
  await expect(page.getByLabel("学习口令", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "进入本周学习" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "进入刷题天梯" })).toHaveCount(
    0,
  );
  await expect(page.locator('form button[type="submit"]')).toHaveCount(1);
  await expect(page.getByText("不需要姓名、手机号或微信授权")).toHaveCount(0);
  await expect(page.getByText("自主学习 · 免费 · 自愿使用")).toHaveCount(0);
  await expect(page.locator(".site-footer")).toHaveCount(0);
  await expect(page.getByLabel("教师密码", { exact: true })).toHaveCount(0);
  await expect(page.locator('a[href^="/teacher"]')).toHaveCount(0);
  await expect(
    page.getByText(/教师入口|我是教师|填入初始教师密码/),
  ).toHaveCount(0);
}

test("the shared login fits narrow screens and the retired teacher link returns home", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const path of ["/", "/ladder", "/teacher/login"]) {
    await page.goto(path);
    await studentOnly(page);
  }
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "artifacts/student-entry-mobile.png",
    fullPage: true,
  });
  await expect(page).toHaveURL("/");
  expect(errors).toEqual([]);
});

test("an information deep link survives demo login and session reload", async ({
  page,
}) => {
  await page.goto("/teacher/ladder?period=all");
  await expect(page.getByLabel("学习口令", { exact: true })).toBeVisible();
  await expect(page.getByLabel("教师密码", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "体验演示" }).click();
  await expect(page).toHaveURL(/\/teacher\/ladder\?period=all$/);
  await expect(page.locator(".student-navigation")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "天梯赛季排位", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(page.getByRole("button", { name: "退出登录" })).toBeVisible();
  expect((await page.request.get("/api/teacher/report")).status()).toBe(200);
  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page).toHaveURL("/");
  await studentOnly(page);
  expect((await page.request.get("/api/teacher/report")).status()).toBe(401);
});

test("every student can browse information and return to the same learning route without changing identity", async ({
  page,
  playwright,
}) => {
  const manager = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-information-fixture" },
  });
  expect(
    (
      await manager.post("/api/auth/login", {
        data: { role: "teacher", password: "replace-with-a-private-local-password" },
      })
    ).status(),
  ).toBe(200);
  expect(
    (
      await manager.post("/api/teacher/roster", {
        data: [{ id: "991905", alias: "信息浏览", pin: "583729" }],
      })
    ).status(),
  ).toBe(201);
  await manager.dispose();
  await page.goto("/");
  await page.getByLabel("学号", { exact: true }).fill("991905");
  await page.getByLabel("学习口令", { exact: true }).fill("583729");
  await page.getByRole("button", { name: "进入本周学习" }).click();
  await expect(page).toHaveURL(/\/memory$/);
  await page.goto("/calendar?from=information");
  await expect(
    page.getByRole("main").getByRole("heading").first(),
  ).toBeVisible();
  const previousCookie = (await page.context().cookies()).find(
    (c) => c.name === "wl_session",
  )!.value;
  const mutations: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/") && r.method() !== "GET")
      mutations.push(r.method() + " " + r.url());
  });
  await page.getByRole("link", { name: "信息后台", exact: true }).click();
  await expect(page).toHaveURL(/\/teacher$/);
  await expect(page.locator(".student-navigation")).toHaveCount(0);
  await expect(page.getByLabel("教师密码", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "周练概览" }),
  ).toBeVisible();
  await page.getByLabel("搜索学生").fill("991905");
  await page.getByRole("button", { name: "信息浏览", exact: true }).click();
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "多周成长" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "学期与专栏进展", exact: true }).click();
  await expect(
    page.getByRole("columnheader", { name: "课本进度", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator(
      'textarea,input[type="file"]:not([hidden]),input[type="checkbox"]',
    ),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "天梯赛季排位", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "天梯赛季排位" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "学期与专栏进展", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "专栏进度", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("查看的学习专栏")).toHaveValue("english-start");
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.reload();
  await page.getByRole("link", { name: "返回学习", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\?from=information$/);
  expect(mutations).toEqual([]);
  expect(
    (await page.context().cookies()).find((c) => c.name === "wl_session")!
      .value,
  ).toBe(previousCookie);
  expect(await (await page.request.get("/api/auth/me")).json()).toMatchObject({
    role: "student",
    id: "991905",
  });
  expect(
    (await page.request.post("/api/teacher/import", { data: {} })).status(),
  ).toBe(403);
  expect((await page.request.get("/api/teacher/ladder")).status()).toBe(403);
  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page).toHaveURL("http://127.0.0.1:5175/");
  await studentOnly(page);
});

test("a quiet demo entry needs no credentials and information pages return to the demo session", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByLabel("学号", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("学习口令", { exact: true })).toHaveValue("");
  const demo = page.getByRole("button", { name: "体验演示", exact: true });
  expect(
    await demo.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
  ).toBeLessThanOrEqual(12);
  await demo.click();
  await expect(page).toHaveURL(/\/memory$/);
  expect(await (await page.request.get("/api/auth/me")).json()).toMatchObject({
    role: "student",
    id: "900000",
    is_demo: true,
  });
  expect(
    await (await page.request.get("/api/learning-path")).json(),
  ).toMatchObject({
    preview_access: true,
    ladder_unlocked: true,
    review_unlocked: true,
  });
  await page.goto("/writing");
  await expect(page.getByLabel("你的三句话")).toBeVisible();
  await page.getByRole("link", { name: "信息后台", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "周练概览" }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "学生列表" })).toBeVisible();
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(
      page.getByRole("link", { name: "返回演示", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      await page.locator(".header-inner").evaluate((header) => {
        const last = header.querySelector(".icon-button")!;
        return (
          last.getBoundingClientRect().right <=
          header.getBoundingClientRect().right - 8
        );
      }),
    ).toBe(true);
    await page.screenshot({
      path: `artifacts/information-demo-${width}.png`,
      fullPage: true,
    });
  }
  await page.getByRole("link", { name: "返回演示", exact: true }).click();
  await expect(page).toHaveURL(/\/writing$/);
  expect(await (await page.request.get("/api/auth/me")).json()).toMatchObject({
    role: "student",
    id: "900000",
  });
  expect(errors).toEqual([]);
});
