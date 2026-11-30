import {
  expect,
  test,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import rawWeek from "../../content/u3-consolidation-week.json" with { type: "json" };
import { weekSchema, type Question } from "../../shared/content";
import type { WeekResponse, Report } from "../../shared/types";
import { finishMemory } from "../helpers/learning-path";
const week = weekSchema.parse(rawWeek);
const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));
async function login(request: APIRequestContext, id: string) {
  expect(
    (
      await request.post("/api/auth/login", {
        data: { role: "student", id, pin: "900000" },
      })
    ).status(),
  ).toBe(200);
}
async function fits(page: Page) {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
}
async function answer(page: Page, q: Question, value = q.answer) {
  await expect(page.locator(".question-prompt")).toHaveText(q.prompt);
  if (q.type === "choice") {
    await page
      .locator(".question-card .options")
      .getByText(value as string, { exact: true })
      .click();
  } else if (q.type === "cloze") {
    for (const word of value as string[])
      await page
        .locator(".cloze-options")
        .getByRole("button", { name: word, exact: true })
        .click();
  } else
    for (const word of value as string[])
      await page
        .locator(".token-bank")
        .getByRole("button", { name: word, exact: true })
        .click();
}
test("weekly reflection, cards, extra practice, delayed retry, auto progression and information report", async ({
  page,
}) => {
  test.setTimeout(120000);
  await login(page.request, "900001");
  await page.goto("/learn/1");
  await expect(page).toHaveURL(/\/memory$/);
  await finishMemory(page.request);
  await page.goto("/learn/1");
  await fits(page);
  let weekReads = 0;
  page.on("request", (request) => {
    if (
      request.method() === "GET" &&
      new URL(request.url()).pathname === "/api/week"
    )
      weekReads++;
  });
  const q = week.stage1_base;
  await answer(page, q[0], "gym");
  await expect(
    page.getByRole("heading", { name: "刚才卡在哪里了？" }),
  ).toBeVisible();
  await expect(page.locator(".question-card .options")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "下一题" })).toHaveCount(0);
  await page.screenshot({
    path: "artifacts/u3-preview/reason-mobile.png",
    fullPage: true,
  });
  expect(weekReads).toBe(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "单词不懂", exact: true }),
  ).toBeVisible();
  weekReads = 0;
  await page.getByRole("button", { name: "单词不懂", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "先认一认这几个词" }),
  ).toBeVisible();
  await fits(page);
  await page.getByRole("button", { name: "翻开词义", exact: true }).click();
  await expect(page.locator(".support-word")).toContainText("餐厅");
  await page.screenshot({
    path: "artifacts/u3-preview/word-support-mobile.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "记住了", exact: true }).click();
  expect(weekReads).toBe(0);
  await page.reload();
  await expect(page.locator(".support-word")).toContainText("gym");
  weekReads = 0;
  await page.getByRole("button", { name: "翻开词义", exact: true }).click();
  await page.getByRole("button", { name: "记住了", exact: true }).click();
  await expect(page.locator(".question-prompt")).toHaveText(q[1].prompt);
  await expect(page.locator(".campus-scene")).toBeVisible();
  await page.screenshot({
    path: "artifacts/u3-preview/campus-question-mobile.png",
    fullPage: true,
  });
  await answer(page, q[1]);
  await answer(page, q[2]);
  await expect(page.getByText("回来再试一题")).toBeVisible();
  // Lose one response after the server has saved it. Retrying must reuse the
  // original UUID and duration rather than turn a saved correction into a 409.
  let dropped = false;
  await page.route("**/api/answer-sync", async (route) => {
    const operations = route.request().postDataJSON()?.operations ?? [];
    if (
      !dropped &&
      operations.some(
        (operation: { body: { action?: string } }) =>
          operation.body.action === "retry",
      )
    ) {
      dropped = true;
      await route.fetch();
      await route.abort("failed");
    } else await route.continue();
  });
  await answer(page, q[0]);
  await expect(page.getByLabel("作答同步")).toContainText("等待重试");
  await expect(page.locator(".question-prompt")).toHaveText(q[3].prompt);
  await page.unroute("**/api/answer-sync");
  await answer(page, q[3], "play");
  await page
    .getByRole("button", { name: "连起来看不懂句子", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "把句子拆开读" }),
  ).toBeVisible();
  await page.screenshot({
    path: "artifacts/u3-preview/sentence-support-mobile.png",
    fullPage: true,
  });
  for (const check of q[3].support!.checks)
    await page
      .locator(".support-reasons")
      .getByRole("button", { name: check.answer, exact: true })
      .click();
  await answer(page, q[4], "is");
  await page.getByRole("button", { name: "粗心没看清", exact: true }).click();
  await answer(page, q[5]);
  await answer(page, q[3]);
  await answer(page, q[6]);
  await answer(page, q[4]);
  for (const question of q.slice(7)) await answer(page, question);
  await expect(page).toHaveURL(/\/learn\/2$/);
  for (const question of week.stage2_grammar) await answer(page, question);
  await expect(
    page.getByRole("heading", { name: "本周基础练习完成。" }),
  ).toBeVisible();
  expect(weekReads).toBe(0);
  const state = (await (
    await page.request.get("/api/week")
  ).json()) as WeekResponse;
  expect(state.progress).toHaveLength(40);
  expect(state.support?.every((t) => t.phase === "resolved")).toBe(true);
  const report = (await (
    await page.request.get("/api/teacher/report?cohort=real")
  ).json()) as Report;
  expect(report.support).toMatchObject({
    tasks: 3,
    resolved: 3,
    word_reviews: 2,
    extra_answers: 2,
    retry_answers: 3,
    reasons: { vocabulary: 1, sentence: 1, attention: 1 },
  });
  await page.goto("/teacher");
  await page
    .getByRole("combobox", { name: "统计数据范围" })
    .selectOption("real");
  await expect(
    page.getByRole("heading", { name: "错因与补练", exact: true }),
  ).toBeVisible();
  await page.locator(".support-report summary").click();
  await fits(page);
  await page.screenshot({
    path: "artifacts/u3-preview/teacher-support-mobile.png",
    fullPage: true,
  });
});

test("four robot missions save programs, debug collisions, repeat, and auto switch lessons", async ({
  page,
}) => {
  test.setTimeout(120000);
  await login(page.request, "900002");
  // Legacy saved lessons remain available by direct link; the catalog now
  // features the park sandbox instead of this earlier route prototype.
  await page.goto("/columns/campus-robot/lessons/find-library");
  await expect(
    page.getByRole("heading", { name: "01 找到图书馆", exact: true }),
  ).toBeVisible();
  await fits(page);
  await page.getByRole("button", { name: "向右 right", exact: true }).click();
  await page.reload();
  await expect(page.locator(".robot-command")).toHaveCount(1);
  await page.getByRole("button", { name: "运行", exact: true }).click();
  await expect(page.getByText("还没到目的地，调整指令再运行。")).toBeVisible();
  await page.getByRole("button", { name: "向右 right", exact: true }).click();
  await page.screenshot({
    path: "artifacts/u3-preview/robot-mobile.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "运行", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "02 指令有先后", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "向上 up", exact: true }).click();
  await page.getByRole("button", { name: "运行", exact: true }).click();
  await expect(page.getByText("前面有障碍，试试绕一绕。")).toBeVisible();
  await page.reload();
  await expect(page.locator(".robot-command")).toHaveCount(1);
  await page.getByRole("button", { name: "清空", exact: true }).click();
  for (const direction of [
    "向右 right",
    "向右 right",
    "向上 up",
    "向上 up",
    "向上 up",
  ])
    await page.getByRole("button", { name: direction, exact: true }).click();
  await page.getByRole("button", { name: "运行", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "03 找出走错的一步", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "运行", exact: true }).click();
  await expect(page.getByText("前面有障碍，试试绕一绕。")).toBeVisible();
  await page
    .getByRole("button", { name: "删除第3条指令", exact: true })
    .click();
  await page.getByRole("button", { name: "向右 right", exact: true }).click();
  await page.getByRole("button", { name: "运行", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "04 一条指令，多走几格", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "向右 right", exact: true }).click();
  for (let i = 0; i < 3; i++)
    await page
      .getByRole("button", { name: "第1条增加一次", exact: true })
      .click();
  await page.getByRole("button", { name: "向上 up", exact: true }).click();
  for (let i = 0; i < 2; i++)
    await page
      .getByRole("button", { name: "第2条增加一次", exact: true })
      .click();
  await fits(page);
  await page.screenshot({
    path: "artifacts/u3-preview/robot-repeat-mobile.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({
    path: "artifacts/u3-preview/robot-desktop.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "运行", exact: true }).click();
  await expect(page.getByText("这一段，学完了")).toBeVisible();
  const detail = await (
    await page.request.get("/api/columns/campus-robot")
  ).json();
  expect(
    detail.lessons.every(
      (l: { completed_steps: number; total_steps: number }) =>
        l.completed_steps === l.total_steps,
    ),
  ).toBe(true);
});

test("whiteboard panes keep reflection, park drafts and the main demo progress separate", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  expect((await page.request.post("/api/auth/demo")).status()).toBe(200);
  await page.goto("/whiteboard");
  await expect(page.locator("iframe")).toHaveCount(2);
  const first = page.frameLocator('iframe[title="1号学习页面"]'),
    second = page.frameLocator('iframe[title="2号学习页面"]');
  await page.getByLabel("1号学习内容").selectOption("/learn/1");
  await page.getByLabel("2号学习内容").selectOption("/learn/1");
  await first
    .locator(".question-card .options")
    .getByText("gym", { exact: true })
    .click();
  await first.getByRole("button", { name: "单词不懂", exact: true }).click();
  await expect(first.locator(".support-word")).toBeVisible();
  await expect(second.locator(".practice-support")).toHaveCount(0);
  await second
    .locator(".question-card .options")
    .getByText("dining hall", { exact: true })
    .click();
  await expect(second.locator(".question-prompt")).toHaveText(
    week.stage1_base[1].prompt,
  );
  for (const slot of [1, 2])
    await page
      .getByLabel(`${slot}号学习内容`)
      .selectOption("/columns/sentence-park");
  for (const frame of [first, second])
    await expect(frame.locator(".park-page")).toBeVisible();
  await first.getByRole("button", { name: "选择摩天轮", exact: true }).click();
  await first
    .getByRole("button", { name: "选择位置 3,4", exact: true })
    .click();
  await expect(first.locator(".park-puzzle")).toBeVisible();
  await expect(second.locator(".park-puzzle")).toHaveCount(0);
  await page.reload();
  await expect(first.locator(".park-puzzle")).toBeVisible();
  await expect(second.locator(".park-puzzle")).toHaveCount(0);
  await page.getByLabel("1号学习内容").selectOption("/learn/1");
  await expect(first.locator(".support-word")).toBeVisible();
  await page
    .getByRole("button", { name: "重新开始1号面板", exact: true })
    .click();
  await expect(first.locator(".question-card .options")).toBeVisible();
  await page.getByLabel("1号学习内容").selectOption("/columns/sentence-park");
  await expect(first.locator(".park-page")).toBeVisible();
  await expect(first.locator(".park-puzzle")).toHaveCount(0);
  const main = (await (
    await page.request.get("/api/week")
  ).json()) as WeekResponse;
  expect(main.progress).toHaveLength(0);
  expect(main.support).toHaveLength(0);
});
