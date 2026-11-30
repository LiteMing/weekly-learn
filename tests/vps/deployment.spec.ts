import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import rawWeek from "../../content/demo-week.json" with { type: "json" };
import rawBank from "../../content/ladder-bank.json" with { type: "json" };
import { weekSchema } from "../../shared/content";
import { ladderBankSchema, type LadderOverview } from "../../shared/ladder";
import type { MemoryResponse } from "../../shared/memory";

// Public smoke runs use a temporary operator-owned account, never a student's.
const credentials = process.env.VPS_VERIFY_FILE
  ? JSON.parse(readFileSync(process.env.VPS_VERIFY_FILE, "utf8"))
  : {
      id: "999991",
      pin: "829371",
      teacher_password: "Local-test-teacher-2026!",
      preview_access: false,
    };

test("production student path, mobile history, calendar and teacher maintenance API", async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  const week = weekSchema.parse(rawWeek);
  await page.goto("/");
  await expect(page.getByLabel("教师密码", { exact: true })).toHaveCount(0);
  await page.getByLabel("学号", { exact: true }).fill(credentials.id);
  await page.getByLabel("学习口令", { exact: true }).fill(credentials.pin);
  await page.getByRole("button", { name: "进入本周学习", exact: true }).click();
  await expect(page).toHaveTitle("每周自检");
  if (credentials.preview_access)
    await expect(page.getByTestId("learning-step-ladder")).toHaveAttribute(
      "href",
      "/ladder",
    );
  else
    await expect(page.getByTestId("learning-step-ladder")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  await page.screenshot({
    path: "artifacts/vps-student-mobile.png",
    fullPage: true,
  });
  await page.getByRole("link", { name: /记忆卡片/ }).click();
  const memory = (await (
    await page.request.get("/api/memory")
  ).json()) as MemoryResponse;
  expect(memory.cards).toHaveLength(44);
  expect(memory.units).toEqual(["U3"]);
  const answeredCards = new Set<string>();
  for (let index = 0; index < memory.cards.length; index++) {
    const flip = page.getByTestId("memory-card");
    const word = await flip.locator(".memory-word").innerText();
    const card = memory.cards.find((item) => item.en === word);
    if (!card) throw new Error("The visible word is missing from the deck");
    expect(answeredCards.has(card.id)).toBe(false);
    answeredCards.add(card.id);
    await expect(flip).toContainText(card.zh);
    if (index === 0)
      await page.screenshot({
        path: "artifacts/vps-memory-mobile.png",
        fullPage: true,
      });
    await page.getByRole("button", { name: card.zh, exact: true }).click();
    if (index === 0) {
      await expect(flip.locator(".memory-word")).not.toHaveText(word);
      const next = await flip.locator(".memory-word").innerText();
      await page.reload();
      await expect(flip.locator(".memory-word")).toHaveText(next);
    }
  }
  await expect(
    page.getByRole("link", { name: "开始做题", exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => (await page.request.get("/api/week")).json())
    .toMatchObject({
      memory: {
        known: 44,
        total: 44,
        passed: 44,
        required: 10,
        unlocked: true,
      },
      progress: [],
    });
  await page.getByRole("link", { name: "开始做题", exact: true }).click();
  const questions = [...week.stage1_base, ...week.stage2_grammar];
  for (const [index, q] of questions.entries()) {
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      q.prompt.split("\n")[0],
    );
    await expect(
      page.getByRole("button", { name: /确认答案|提交这道题|下一题/ }),
    ).toHaveCount(0);
    if (q.type === "choice") {
      await page
        .getByRole("group", { name: "答案选项" })
        .getByRole("button", {
          name: `${String.fromCharCode(65 + q.options.indexOf(q.answer))} ${q.answer}`,
          exact: true,
        })
        .click();
    } else if (q.type === "cloze") {
      for (const [gap, word] of q.answer.entries())
        await page
          .getByRole("group", { name: `第 ${gap + 1} 空选项` })
          .getByRole("button", { name: word, exact: true })
          .click();
    } else throw new Error("Weekly questions must be choice or cloze");
    if (index === 0) {
      await expect(page.getByRole("heading", { level: 1 })).toContainText(
        questions[1].prompt.split("\n")[0],
      );
      const target = page.locator(".question-live .question-prompt");
      const box = await target.boundingBox();
      if (!box) throw Error("Missing swipe target");
      const cdp = await page.context().newCDPSession(page);
      const x = Math.min(box.x + box.width - 12, 320),
        y = box.y + box.height / 2;
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      for (let step = 1; step <= 8; step++)
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: x - step * 20, y }],
        });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await cdp.detach();
      await expect(
        page.getByRole("region", { name: "已答题目解析" }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "回到当前题", exact: true })
        .click();
    }
  }
  await expect(
    page.getByRole("link", { name: "刷题天梯", exact: true }),
  ).toBeVisible();
  await page.goto("/ladder");
  const overview = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(overview.joined).toBe(true);
  await expect(page.getByTestId("rank-shortcut")).toBeVisible();
  await page.getByRole("button", { name: "开始挑战", exact: true }).click();
  await expect(page.getByRole("region", { name: "天梯练习题" })).toBeVisible();
  for (let streak = 1; streak <= 3; streak++) {
    const current = (await (
      await page.request.get("/api/ladder")
    ).json()) as LadderOverview;
    const ticket = current.active_ticket!;
    const question = ladderBankSchema
      .parse(rawBank)
      .questions.find((q) => q.id === ticket.question.id)!;
    if (ticket.question.type !== "choice" || question.type !== "choice")
      throw Error("Expected core choice");
    if (ticket.mode === "ranked") await page.waitForTimeout(1100);
    await page
      .getByRole("group", { name: "天梯答案选项" })
      .getByRole("button", {
        name: `${String.fromCharCode(65 + ticket.question.options.indexOf(question.answer))} ${question.answer}`,
        exact: true,
      })
      .click();
    await expect(
      page.getByTestId("ladder-combo").locator(".arena-combo-count strong"),
    ).toHaveText(String(streak));
    await expect(page.getByTestId("arena-score")).toHaveText(
      String([10, 22, 36][streak - 1]),
    );
    if (streak < 3)
      await expect
        .poll(async () => {
          const state = (await (
            await page.request.get("/api/ladder")
          ).json()) as LadderOverview;
          return Boolean(
            state.active_ticket && state.active_ticket.id !== ticket.id,
          );
        })
        .toBe(true);
  }
  await page.screenshot({
    path: "artifacts/vps-ladder-arena-mobile.png",
    fullPage: true,
  });
  await expect(
    page.getByRole("link", { name: "学习回顾", exact: true }),
  ).toBeVisible();
  await page.goto("/progress");
  await expect(
    page.getByRole("heading", { name: "学习回顾", exact: true }),
  ).toBeVisible();
  await page.goto("/calendar");
  await expect(page.getByTestId("calendar-demo-G7-U3-W2")).toBeVisible();
  await page.getByText("往期学习 · 7 周", { exact: true }).click();
  await expect(page.getByTestId("calendar-demo-G7-SU1-W1")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const teacherContext = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
  });
  try {
    const teacherPage = await teacherContext.newPage();
    expect(
      (
        await teacherPage.request.post("/api/auth/login", {
          data: { role: "teacher", password: credentials.teacher_password },
        })
      ).status(),
    ).toBe(200);
    await teacherPage.goto("/teacher");
    await expect(
      teacherPage.getByRole("heading", { name: "周练概览" }),
    ).toBeVisible();
    expect(
      (
        await teacherPage.request.get("/api/teacher/report?cohort=real")
      ).status(),
    ).toBe(200);
    expect((await teacherPage.request.get("/api/teacher/ai")).status()).toBe(
      200,
    );
  } finally {
    await teacherContext.close();
  }
  expect(errors).toEqual([]);
});
