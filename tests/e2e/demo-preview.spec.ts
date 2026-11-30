import { expect, test } from "@playwright/test";
import rawWeek from "../../content/demo-week.json" with { type: "json" };

test.use({
  viewport: { width: 390, height: 844 },
  extraHTTPHeaders: { "cf-connecting-ip": "e2e-demo-preview" },
});

test("demo accounts can preview all student pages with no progress locks and no fabricated completion", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByLabel("学号", { exact: true }).fill("01");
  await page.getByLabel("学习口令", { exact: true }).fill("2468");
  await page.getByRole("button", { name: "进入本周学习", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "退出登录", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "本周单元", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/memory$/);
  await expect(
    page.getByRole("heading", { name: "记忆卡片", exact: true }),
  ).toBeVisible();
  await expect(page.locator('.unit-steps [aria-current="step"]')).toContainText(
    "记忆卡片",
  );
  await expect(
    page.getByRole("group", { name: "答案选项", exact: true }),
  ).toHaveCount(0);
  const before = await (await page.request.get("/api/week")).json();
  expect(before.progress).toEqual([]);
  expect(before.preview_access).toBe(true);
  const stages = page.getByRole("navigation", { name: "本周关卡" });
  await expect(stages.getByRole("link")).toHaveCount(4);
  await expect(
    page.locator(".unit-step-locked, .path-step.locked"),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "开始做题", exact: true }).click();
  await expect(page).toHaveURL(/\/learn\/1$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    rawWeek.stage1_base[0].prompt.split("\n")[0],
  );
  await stages.getByRole("link", { name: /语法自检/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    rawWeek.stage2_grammar[0].prompt.split("\n")[0],
  );
  await page.getByRole("link", { name: /微表达/ }).click();
  await expect(page.getByLabel("你的三句话")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("你的三句话")).toBeVisible();
  await page.getByRole("link", { name: "刷题天梯", exact: true }).click();
  await expect(page.getByTestId("rank-shortcut")).toBeVisible();
  await page.getByRole("link", { name: "学习回顾", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "学习回顾", exact: true }),
  ).toBeVisible();
  for (const path of [
    "/review",
    "/calendar",
    "/memory",
    "/learn/1",
    "/learn/2",
    "/writing",
  ]) {
    await page.goto(path);
    await expect(
      page.getByRole("main").getByRole("heading").first(),
    ).toBeVisible();
    await expect(
      page.locator(".path-gate, .unit-step-locked, .path-step.locked"),
    ).toHaveCount(0);
  }
  const after = await (await page.request.get("/api/week")).json();
  expect(after.progress).toEqual(before.progress);
  expect(after.memory).toEqual(before.memory);
  expect((await page.request.get("/api/teacher/report")).status()).toBe(200);
  await page.screenshot({
    path: "artifacts/demo-all-stages-mobile.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
