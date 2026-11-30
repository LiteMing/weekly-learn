import { expect, test } from "@playwright/test";
import type { MemoryResponse } from "../../shared/memory";

test.use({ extraHTTPHeaders: { "cf-connecting-ip": "e2e-memory-cards" } });

test("a complete unit repeats continuously, unlocks exercises at N unique weekly passes and resumes across devices", async ({
  page,
  playwright,
  browser,
}) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-memory-teacher" },
  });
  try {
    expect(
      (
        await teacher.post("/api/auth/login", {
          data: { role: "teacher", password: "replace-with-a-private-local-password" },
        })
      ).status(),
    ).toBe(200);
    expect(
      (
        await teacher.post("/api/teacher/roster", {
          data: [{ id: "903", alias: "记忆海獭", pin: "583729" }],
        })
      ).status(),
    ).toBe(201);
  } finally {
    await teacher.dispose();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page).toHaveTitle("每周自检");
  await expect(page.locator(".brand")).toContainText("每周自检");
  await page.getByLabel("学号", { exact: true }).fill("903");
  await page.getByLabel("学习口令", { exact: true }).fill("583729");
  await page.getByRole("button", { name: "进入本周学习", exact: true }).click();
  await expect(page).toHaveURL(/\/memory$/);
  await expect(
    page.getByRole("navigation", { name: "本周关卡" }).getByRole("link"),
  ).toHaveCount(1);
  await expect(page.getByTestId("learning-step-week")).toHaveAttribute(
    "aria-current",
    "page",
  );
  const front = page.getByTestId("memory-card");
  const known = front.getByRole("button").last();
  await expect(known).toBeEnabled();
  await expect(front).toBeFocused();
  const deck = (await (
    await page.request.get("/api/memory")
  ).json()) as MemoryResponse;
  expect(deck.cards).toHaveLength(44);
  expect(deck.units).toEqual(["U3"]);
  expect(deck.required_count).toBe(10);
  const question = (await (await page.request.get("/api/week")).json()).week
    .stage1_base[0];
  expect(
    (
      await page.request.post("/api/answer", {
        data: {
          week_id: deck.week_id,
          question_id: question.id,
          answer: "across from",
          duration_ms: 5000,
        },
      })
    ).status(),
  ).toBe(403);
  const first = deck.cards[0];
  await expect(front).toContainText(first.en);

  await expect(front).toContainText(first.zh);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const bounds = await known.boundingBox();
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    const navigation = await page.locator(".student-navigation").boundingBox();
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(navigation!.y);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "artifacts/memory-card-mobile.png",
    fullPage: true,
  });
  await front
    .getByRole("button")
    .filter({ hasNotText: first.zh })
    .first()
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "继续" }).click();
  await expect(front).toContainText(deck.cards[1].en);
  await expect(known).toBeEnabled();
  await page.reload();
  await expect(front).toContainText(deck.cards[1].en);
  // The card changes locally even if the first background request fails.
  await page.route(
    "**/api/answer-sync",
    async (route) => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "连接中断，请重试" }),
      });
    },
    { times: 1 },
  );
  await front
    .getByRole("button", { name: deck.cards[1].zh, exact: true })
    .click();
  await expect(front).toContainText(deck.cards[2].en);
  for (const [i, card] of [...deck.cards.slice(2), first].entries()) {
    await expect(front).toContainText(card.en);
    await expect(known).toBeEnabled();

    await front.getByRole("button", { name: card.zh, exact: true }).click();
    const passed = i + 2;
    if (passed === 9) {
      await expect(
        page.getByText("再通过 1 张，解锁练习", { exact: true }),
      ).toBeVisible();
      await page.goto("/learn/1");
      await expect(page).toHaveURL(/\/memory$/);
    }
    if (passed === 10) {
      await expect(
        page.getByRole("link", { name: "开始做题", exact: true }),
      ).toBeVisible();
      await expect(page).toHaveURL(/\/memory$/);
      await expect(known).toBeEnabled();
      const bounds = await known.boundingBox();
      const navigation = await page
        .locator(".student-navigation")
        .boundingBox();
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(navigation!.y);
      await page.screenshot({
        path: "artifacts/memory-target-met-mobile.png",
        fullPage: true,
      });
    }
  }
  await expect(front).toContainText(deck.cards[1].en);
  await expect(page.getByLabel("作答同步")).toContainText("进度已同步");
  await expect(page.getByText("本周目标已完成", { exact: true })).toBeVisible();
  await page.locator(".memory-wordlist summary").click();
  await expect(page.locator(".memory-wordlist dt")).toHaveText(
    deck.cards.map((c) => c.en),
  );
  await page.locator(".memory-wordlist summary").click();
  await expect(
    page.getByRole("button", { name: /提交|下一张|下一题/ }),
  ).toHaveCount(0);
  const week = await (await page.request.get("/api/week")).json();
  expect(week.memory).toEqual({
    known: 44,
    total: 44,
    passed: 44,
    required: 10,
    unlocked: true,
  });
  expect(week.progress).toEqual([]);
  await expect(page.getByTestId("learning-step-ladder")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  const device = await browser.newContext();
  try {
    expect(
      (
        await device.request.post("http://127.0.0.1:5175/api/auth/login", {
          data: { role: "student", id: "903", pin: "583729" },
        })
      ).status(),
    ).toBe(200);
    const mobile = await device.newPage();
    await mobile.goto("http://127.0.0.1:5175/memory");
    await expect(mobile.getByTestId("memory-card")).toContainText(
      deck.cards[1].en,
    );
    await expect(
      mobile.getByText("本周目标已完成", { exact: true }),
    ).toBeVisible();
  } finally {
    await device.close();
  }

  await front
    .getByRole("button")
    .filter({ hasNotText: deck.cards[1].zh })
    .first()
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "继续" }).click();
  await expect(page.getByLabel("作答同步")).toContainText("进度已同步");
  expect(
    (await (await page.request.get("/api/week")).json()).memory,
  ).toMatchObject({ known: 43, passed: 44, unlocked: true });
  await page.getByRole("link", { name: "开始做题", exact: true }).click();
  await expect(page).toHaveURL(/\/learn\/1$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});

test("assigned vocabulary takes priority and every required card must pass without resetting existing progress", async ({
  page,
  playwright,
}) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-memory-requirement-teacher" },
  });
  const other = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-memory-requirement-other" },
  });
  try {
    expect(
      (
        await teacher.post("/api/auth/login", {
          data: { role: "teacher", password: "replace-with-a-private-local-password" },
        })
      ).status(),
    ).toBe(200);
    expect(
      (
        await teacher.post("/api/teacher/roster", {
          data: [
            { id: "904", alias: "必做海獭", pin: "583729" },
            { id: "905", alias: "常规海獭", pin: "583729" },
          ],
        })
      ).status(),
    ).toBe(201);
    expect(
      (
        await teacher.post("/api/teacher/classes", {
          data: {
            schema_version: 1,
            classes: [{ id: "memory-test", name: "记忆测试班" }],
            students: [
              { id: "904", class_id: "memory-test" },
              { id: "905", class_id: "memory-test" },
            ],
          },
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await page.request.post("/api/auth/login", {
          data: { role: "student", id: "904", pin: "583729" },
        })
      ).status(),
    ).toBe(200);
    const deck = (await (
      await page.request.get("/api/memory")
    ).json()) as MemoryResponse;
    const required = deck.cards.slice(0, 25);
    for (const card of [required[0], ...deck.cards.slice(25, 35)]) {
      expect(
        (
          await page.request.post("/api/memory/review", {
            data: { week_id: deck.week_id, card_id: card.id, meaning: card.zh },
          })
        ).status(),
      ).toBe(200);
    }
    const assignment = {
      week_id: deck.week_id,
      class_id: "memory-test",
      student_ids: ["904"],
      label: "课本 p.36—39 词汇",
      card_ids: required.map((c) => c.id),
    };
    for (let i = 0; i < 2; i++) {
      expect(
        (
          await teacher.post("/api/teacher/memory-requirements", {
            data: assignment,
          })
        ).status(),
      ).toBe(200);
    }
    expect(
      (
        await other.post("/api/auth/login", {
          data: { role: "student", id: "905", pin: "583729" },
        })
      ).status(),
    ).toBe(200);
    const unchanged = (await (
      await other.get("/api/memory")
    ).json()) as MemoryResponse;
    expect(unchanged.required_count).toBe(10);
    expect(unchanged.requirement).toBeUndefined();
    expect(
      (await (await page.request.get("/api/week")).json()).memory,
    ).toMatchObject({
      passed: 1,
      known: 11,
      required: 25,
      unlocked: false,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/memory");
    const front = page.getByTestId("memory-card");
    const known = front.getByRole("button").last();
    await expect(page.locator(".memory-required-label")).toHaveText(
      "必做课本 p.36—39 词汇 · 25 张",
    );
    await expect(front).toContainText(required[1].en);
    await expect(front.locator(".memory-unit")).toContainText("必做");
    await expect(
      page.getByText("再通过 24 张，解锁练习", { exact: true }),
    ).toBeVisible();

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const bounds = await known.boundingBox();
      const navigation = await page
        .locator(".student-navigation")
        .boundingBox();
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(navigation!.y);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: "artifacts/memory-required-390.png",
      fullPage: true,
    });
    await front
      .getByRole("button")
      .filter({ hasNotText: required[1].zh })
      .first()
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "继续" })
      .click();
    await expect(front).toContainText(required[2].en);
    await page.reload();
    await expect(front).toContainText(required[2].en);
    for (const [i, card] of [...required.slice(2), required[1]].entries()) {
      await expect(front).toContainText(card.en);

      await front.getByRole("button", { name: card.zh, exact: true }).click();
      if (i === 22) {
        await expect(
          page.getByText("再通过 1 张，解锁练习", { exact: true }),
        ).toBeVisible();
        await expect(page.getByLabel("作答同步")).toContainText("进度已同步");
        expect(
          (await (await page.request.get("/api/week")).json()).memory,
        ).toMatchObject({ passed: 24, required: 25, unlocked: false });
        await page.goto("/learn/1");
        await expect(page).toHaveURL(/\/memory$/);
      }
    }
    await expect(
      page.getByText("本周目标已完成", { exact: true }),
    ).toBeVisible();
    expect(
      (await (await page.request.get("/api/week")).json()).memory,
    ).toMatchObject({
      passed: 25,
      known: 35,
      required: 25,
      unlocked: true,
    });
    await page.reload();
    await expect(
      page.getByText("本周目标已完成", { exact: true }),
    ).toBeVisible();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const bounds = await known.boundingBox();
      const navigation = await page
        .locator(".student-navigation")
        .boundingBox();
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(navigation!.y);
    }
    await page.screenshot({
      path: "artifacts/memory-required-complete-1280.png",
      fullPage: true,
    });
    await page.getByRole("link", { name: "开始做题", exact: true }).click();
    await expect(page).toHaveURL(/\/learn\/1$/);
    expect(errors).toEqual([]);
  } finally {
    await other.dispose();
    await teacher.dispose();
  }
});
