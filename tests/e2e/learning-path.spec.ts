import { expect, test } from "@playwright/test";
import rawWeek from "../../content/demo-week.json" with { type: "json" };
import rawBank from "../../content/ladder-bank.json" with { type: "json" };
import { weekSchema } from "../../shared/content";
import { ladderBankSchema, type LadderOverview } from "../../shared/ladder";
import type { LearningPath } from "../../shared/learning-path";
import { finishMemory } from "../helpers/learning-path";

test("the mobile learning path unlocks in order, enters the ladder by default and survives reload", async ({
  page,
  playwright,
}) => {
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-learning-path" },
  });
  try {
    expect(
      (
        await teacher.post("/api/auth/login", {
          data: {
            role: "teacher",
            password: "replace-with-a-private-local-password",
          },
        })
      ).status(),
    ).toBe(200);
    expect(
      (
        await teacher.post("/api/teacher/roster", {
          data: [{ id: "901", alias: "主线海獭", pin: "583729" }],
        })
      ).status(),
    ).toBe(201);
  } finally {
    await teacher.dispose();
  }
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  expect((await page.request.get("/api/learning-path")).status()).toBe(401);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("学号", { exact: true }).fill("901");
  await page.getByLabel("学习口令", { exact: true }).fill("583729");
  await page.getByRole("button", { name: "进入本周学习", exact: true }).click();
  await expect(page).toHaveURL(/\/memory$/);
  await finishMemory(page.request);
  await page.goto("/");
  await expect(page.getByTestId("learning-step-ladder")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(page.locator(".site-footer")).toHaveCount(0);
  await expect(page.getByTestId("learning-step-review")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(page.locator(".path-arrow")).toHaveCount(2);
  await expect(page.locator(".student-navigation .path-step")).toHaveCount(4);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const nodes = await page
      .locator(".path-step")
      .evaluateAll((items) =>
        items.map((item) => item.getBoundingClientRect().top),
      );
    expect(new Set(nodes).size).toBe(1);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "artifacts/learning-path-locked.png",
    fullPage: true,
  });
  for (const path of ["/ladder", "/progress", "/review"]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "先完成本周练习", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "天梯练习题" })).toHaveCount(
      0,
    );
  }
  const week = weekSchema.parse(rawWeek);
  const all = [...week.stage1_base, ...week.stage2_grammar];
  for (const question of all.slice(0, -1)) {
    expect(
      (
        await page.request.post("/api/answer", {
          data: {
            week_id: week.week_id,
            question_id: question.id,
            answer: question.answer,
            duration_ms: 5000,
          },
        })
      ).status(),
    ).toBe(200);
  }
  await page.goto("/");
  const last = all.at(-1)!;
  await expect(
    page.getByRole("heading", { name: last.prompt, exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("learning-step-ladder")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  if (last.type === "cloze") {
    for (const [gap, word] of last.answer.entries())
      await page
        .getByRole("group", { name: `第 ${gap + 1} 空选项` })
        .getByRole("button", { name: word, exact: true })
        .click();
  } else if (last.type === "choice") {
    const i = last.options.indexOf(last.answer);
    await page
      .getByRole("group", { name: "答案选项" })
      .getByRole("button", {
        name: `${String.fromCharCode(65 + i)} ${last.answer}`,
        exact: true,
      })
      .click();
  } else throw new Error("Expected a weekly choice or cloze question");
  await expect(
    page.getByRole("link", { name: "刷题天梯", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("learning-step-review")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.goto("/progress");
  await expect(
    page.getByRole("heading", { name: "去天梯练一道题", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "进入天梯", exact: true }).click();
  await expect(page.getByTestId("rank-shortcut")).toContainText("暂未上榜");
  const initial = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(initial.joined).toBe(true);
  await page.getByRole("button", { name: "看榜单", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "榜单与积分" });
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog.getByRole("list", { name: "本周天梯榜" })).toBeVisible();
  await dialog.getByRole("button", { name: "关闭榜单与积分" }).click();
  await page.reload();
  const reloaded = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(reloaded.me?.entry_id).toBe(initial.me?.entry_id);
  await page.getByRole("button", { name: "开始挑战", exact: true }).click();
  const current = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  const ticket = current.active_ticket!;
  const question = ladderBankSchema
    .parse(rawBank)
    .questions.find((q) => q.id === ticket.question.id)!;
  if (question.type !== "choice" || ticket.question.type !== "choice")
    throw new Error("Expected core choice");
  const index = ticket.question.options.indexOf(question.answer);
  await page
    .getByRole("group", { name: "天梯答案选项" })
    .getByRole("button", {
      name: `${String.fromCharCode(65 + index)} ${question.answer}`,
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("link", { name: "学习回顾", exact: true }),
  ).toBeVisible();
  const path = (await (
    await page.request.get("/api/learning-path")
  ).json()) as LearningPath;
  expect(path).toMatchObject({
    ladder_unlocked: true,
    review_unlocked: true,
    ladder_done: 1,
  });
  await page.screenshot({
    path: "artifacts/learning-path-unlocked.png",
    fullPage: true,
  });
  await page.getByRole("link", { name: "学习回顾", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "学习回顾", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "学习回顾", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /学习日历/ })).toBeVisible();
  expect(errors).toEqual([]);
});
