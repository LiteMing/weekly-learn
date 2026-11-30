import { expect, test } from "@playwright/test";
import type { LadderOverview } from "../../shared/ladder";
import { finishWeek } from "../helpers/learning-path";

test("weekly entry, compact mobile layout and a keyboard-accessible ladder board preserve the question", async ({
  page,
  playwright,
}) => {
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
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
          data: [{ id: "301", alias: "体验海獭", pin: "583729" }],
        })
      ).status(),
    ).toBe(201);
  } finally {
    await teacher.dispose();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "进入本周学习", exact: true }),
  ).toBeVisible();
  await page.getByLabel("学号", { exact: true }).fill("301");
  await page.getByLabel("学习口令", { exact: true }).fill("583729");
  await page.getByRole("button", { name: "进入本周学习", exact: true }).click();
  await expect(page.getByRole("button", { name: "退出登录" })).toBeVisible();
  await expect(page).toHaveURL("http://127.0.0.1:5175/memory");
  await finishWeek(page.request);
  await page.goto("/ladder");
  await expect(page.getByTestId("rank-shortcut")).toContainText("暂未上榜");
  await expect(page.getByRole("group", { name: "练习方式" })).toHaveCount(0);
  await page.getByRole("button", { name: "开始挑战", exact: true }).click();
  await expect(page.getByRole("region", { name: "天梯练习题" })).toBeVisible();
  const before = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  const question = page
    .getByRole("region", { name: "天梯练习题" })
    .getByRole("heading");
  const prompt = await question.innerText();
  const boardButton = page.getByRole("button", { name: "看榜单", exact: true });
  await boardButton.click();
  const dialog = page.getByRole("dialog", { name: "榜单与积分", exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("list", { name: "本周天梯榜" })).toBeVisible();
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(boardButton).toBeFocused();
  await expect(question).toHaveText(prompt);
  const after = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(after.active_ticket?.id).toBe(before.active_ticket?.id);
  await expect(
    page.getByRole("button", { name: "看榜单", exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: /榜单与积分.*人参与|奖励积分/ }),
  ).toHaveCount(0);
  await boardButton.click();
  await expect(dialog).toBeVisible();
  await dialog.getByText("计分与题库说明", { exact: true }).click();
  await expect(dialog.getByText(/答题计分不限次。新题基础分/)).toBeVisible();
  await expect(dialog.getByText(/每天最多领取|本周不再计分/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "关闭榜单与积分" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(question).toHaveText(prompt);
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
    path: "artifacts/experience-ladder-mobile.png",
    fullPage: true,
  });
  // 默认参加；退出后可以一键恢复，不要求再次勾选确认。
  await boardButton.click();
  await dialog.getByRole("button", { name: "退出本周榜单" }).click();
  await expect(dialog.getByRole("button", { name: "恢复参加" })).toBeEnabled();
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "恢复参加" }).click();
  await expect(page.getByTestId("rank-shortcut")).toContainText("暂未上榜");
  await dialog.getByRole("button", { name: "关闭榜单与积分" }).click();
  const joined = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(joined.active_ticket).toBeNull();
  await expect(
    page.getByRole("button", { name: "开始挑战", exact: true }),
  ).toBeEnabled();
  expect(errors).toEqual([]);
});

test("teacher can copy a briefing built from the currently selected real cohort", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/teacher");
  await page.getByLabel("教师密码", { exact: true }).fill("replace-with-a-private-local-password");
  await page.getByRole("button", { name: "进入教师工作台" }).click();
  await page.getByRole("link", { name: "周练错题与讲评" }).click();
  const copy = page.getByRole("button", { name: "复制讲评提纲", exact: true });
  await expect(copy).toBeVisible();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) =>
      url.pathname === "/api/teacher/report" &&
      url.searchParams.get("cohort") === "real",
    async (route) => {
      await pending;
      await route.continue();
    },
  );
  await page.getByLabel("统计数据范围").selectOption("real");
  try {
    // The previous cohort's report is removed while the new one loads.
    await expect(copy).not.toBeVisible();
  } finally {
    release();
  }
  await expect(copy).toBeEnabled();
  await expect(
    page.getByRole("cell", { name: "301 体验海獭", exact: true }),
  ).toBeVisible();
  await copy.click();
  await expect(page.getByRole("status")).toContainText("讲评提纲已复制");
  const briefing = await page.evaluate(() => navigator.clipboard.readText());
  expect(briefing).toContain("正式账号");
  expect(briefing).toContain("周一课堂讲评");
  expect(briefing).toContain("不能作为敷衍或作弊结论");
  expect(briefing).not.toContain("演示账号");
});
