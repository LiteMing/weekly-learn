import { expect, test, type Locator, type Page } from "@playwright/test";
import raw from "../../content/demo-week.json" with { type: "json" };
import rawBank from "../../content/ladder-bank.json" with { type: "json" };
import {
  ladderBankSchema,
  type LadderOverview,
  type LadderTicket,
} from "../../shared/ladder";
import type { WeekResponse } from "../../shared/types";
import { finishMemory, finishWeek } from "../helpers/learning-path";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
const bank = ladderBankSchema.parse(rawBank);

test.beforeAll(async ({ playwright }) => {
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-question-history" },
  });
  try {
    expect(
      (
        await teacher.post("/api/auth/login", {
          data: { role: "teacher", password: "replace-with-a-private-local-password" },
        })
      ).status(),
    ).toBe(200);
    expect([201, 409]).toContain(
      (
        await teacher.post("/api/teacher/roster", {
          data: ["801", "802", "803", "804"].map((id) => ({
            id,
            alias: `回看${id}`,
            pin: "583729",
          })),
        })
      ).status(),
    );
  } finally {
    await teacher.dispose();
  }
});

test.afterEach(async ({ page }) => {
  // This file owns only its test accounts. Leave the ranked board even if an
  // assertion failed, so later ranking fixtures do not inherit a participant.
  const me = await page.request.get("/api/auth/me");
  if (!me.ok()) return;
  const user = await me.json();
  if (
    user.role !== "student" ||
    !["801", "802", "803", "804"].includes(user.id)
  )
    return;
  if ((await overview(page)).joined)
    expect(
      (await page.request.post("/api/ladder/leave", { data: {} })).status(),
    ).toBe(200);
});

async function login(page: Page, id: string) {
  expect(
    (
      await page.request.post("/api/auth/login", {
        data: { role: "student", id, pin: "583729" },
      })
    ).status(),
  ).toBe(200);
  await finishMemory(page.request);
}
async function seed(page: Page, count: number, wrong = false) {
  for (const q of raw.stage1_base.slice(0, count)) {
    if (q.type !== "choice") throw Error("Expected demo choice");
    const answer = wrong ? q.options.find((o) => o !== q.answer) : q.answer;
    for (let attempt = 0; attempt < (wrong ? 2 : 1); attempt++)
      expect(
        (
          await page.request.post("/api/answer", {
            data: {
              week_id: raw.week_id,
              question_id: q.id,
              answer,
              duration_ms: 5000,
            },
          })
        ).status(),
      ).toBe(200);
  }
}
async function swipe(
  page: Page,
  target: Locator,
  direction: "left" | "right",
  distance = 150,
  vertical = 0,
) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw Error("Swipe target not visible");
  const x =
    direction === "left"
      ? Math.min(box.x + box.width - 12, 320)
      : Math.max(box.x + 12, 70);
  const y = box.y + box.height / 2;
  const dx = direction === "left" ? -distance : distance;
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    for (let step = 1; step <= 8; step++)
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + (dx * step) / 8, y: y + (vertical * step) / 8 }],
      });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await cdp.detach();
  }
}
const review = (page: Page) =>
  page.getByRole("region", { name: "已答题目解析" });
const liveTitle = (page: Page) =>
  page.locator(".question-live .question-prompt");
async function overview(page: Page) {
  return (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
}
async function chooseLadder(page: Page, ticket: LadderTicket, correct = true) {
  const q = bank.questions.find((q) => q.id === ticket.question.id)!;
  if (q.type !== "choice" || ticket.question.type !== "choice")
    throw Error("Expected core choice");
  const value = correct ? q.answer : q.options.find((o) => o !== q.answer)!;
  await page
    .getByRole("group", { name: "天梯答案选项" })
    .getByRole("button", {
      name:
        String.fromCharCode(65 + ticket.question.options.indexOf(value)) +
        " " +
        value,
      exact: true,
    })
    .click();
  await expect(page.getByRole("status")).toContainText(
    correct ? "答对了" : "看看这一处",
  );
  return q;
}

test("left swipes browse completed weekly answers and right swipes preserve an unfinished cloze", async ({
  page,
}) => {
  await login(page, "801");
  await seed(page, 2);
  await page.goto("/");
  const q = raw.stage1_base[2];
  await expect(liveTitle(page)).toContainText(q.prompt);
  await page
    .getByRole("group", { name: "第 1 空选项" })
    .getByRole("button", { name: "Are", exact: true })
    .click();
  const before = (await (
    await page.request.get("/api/week")
  ).json()) as WeekResponse;
  let writes = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/answer")) writes++;
  });
  await swipe(page, liveTitle(page), "left", 30);
  await expect(review(page)).toHaveCount(0);
  await swipe(page, liveTitle(page), "left");
  await expect(review(page)).toContainText(raw.stage1_base[1].explanation);
  await expect(review(page)).toContainText("dining hall");
  await swipe(page, review(page).getByRole("heading"), "left");
  await expect(review(page)).toContainText(raw.stage1_base[0].explanation);
  await expect(
    page.getByRole("button", { name: "上一题解析", exact: true }),
  ).toBeDisabled();
  await swipe(page, review(page).getByRole("heading"), "left");
  await expect(review(page)).toContainText(raw.stage1_base[0].explanation);
  await swipe(page, review(page).getByRole("heading"), "right");
  await expect(review(page)).toContainText(raw.stage1_base[1].explanation);
  await page.screenshot({
    path: "artifacts/weekly-swipe-review-mobile.png",
    fullPage: true,
  });
  await swipe(page, review(page).getByRole("heading"), "right");
  await expect(review(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "第 1 空：Are", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("group", { name: "第 2 空选项" })).toBeVisible();
  expect(writes).toBe(0);
  expect(
    ((await (await page.request.get("/api/week")).json()) as WeekResponse)
      .progress,
  ).toEqual(before.progress);
  // Vertical page scroll remains a scroll, even with a history available.
  await page.setViewportSize({ width: 390, height: 520 });
  await liveTitle(page).scrollIntoViewIfNeeded();
  const beforeScroll = await page.evaluate(() => window.scrollY);
  await swipe(page, liveTitle(page), "left", 8, -110);
  await expect(review(page)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(beforeScroll);
});

test("swiping over a choice does not submit it; reviewing pauses automatic advance and stays available after completion", async ({
  page,
}) => {
  await login(page, "802");
  await seed(page, 1, true);
  await page.clock.install();
  await page.goto("/");
  const q = raw.stage1_base[1];
  await expect(liveTitle(page)).toContainText(q.prompt.split("\n")[0]);
  await swipe(
    page,
    page.getByRole("button", { name: "A sports field", exact: true }),
    "left",
  );
  await expect(review(page)).toContainText("待巩固");
  await expect(review(page)).toContainText(raw.stage1_base[0].explanation);
  expect(
    ((await (await page.request.get("/api/week")).json()) as WeekResponse)
      .progress,
  ).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(liveTitle(page)).toBeFocused();
  if (q.type !== "choice") throw Error("Expected choice");
  await page
    .getByRole("button", { name: "C dining hall", exact: true })
    .press("Enter");
  await expect(page.getByRole("status")).toContainText("答对了");
  await page
    .getByRole("button", { name: "上一题解析", exact: true })
    .press("Enter");
  await page.clock.runFor(2000);
  await expect(review(page)).toContainText(raw.stage1_base[0].explanation);
  await page
    .getByRole("button", { name: "回到当前题", exact: true })
    .first()
    .press("Enter");
  await expect(liveTitle(page)).toContainText(q.prompt.split("\n")[0]);
  await page.clock.runFor(1000);
  await expect(liveTitle(page)).toContainText(raw.stage1_base[2].prompt);
  await page.reload();
  await page.getByRole("button", { name: "上一题解析", exact: true }).click();
  await expect(review(page)).toContainText(q.explanation);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  const all = [...raw.stage1_base, ...raw.stage2_grammar];
  for (const question of all.slice(2))
    expect(
      (
        await page.request.post("/api/answer", {
          data: {
            week_id: raw.week_id,
            question_id: question.id,
            answer: question.answer,
            duration_ms: 5000,
          },
        })
      ).status(),
    ).toBe(200);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "本周基础练习完成。" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "上一题解析", exact: true }).click();
  await expect(review(page)).toContainText(
    raw.stage2_grammar.at(-1)!.explanation,
  );
});

test("ranked ladder history shows correct and wrong explanations without changing the live ticket, quota or score", async ({
  page,
}) => {
  await login(page, "803");
  await finishWeek(page.request);
  expect(
    (
      await page.request.post("/api/ladder/join", { data: { consent: true } })
    ).status(),
  ).toBe(200);
  const first = (await (
    await page.request.post("/api/ladder/next", {
      data: { pool: "core", mode: "ranked" },
    })
  ).json()) as LadderTicket;
  await page.clock.install();
  await page.goto("/ladder");
  const q1 = await chooseLadder(page, first);
  await expect(
    page.getByRole("region", { name: "天梯练习题" }),
  ).not.toHaveAttribute("aria-busy", "true");
  await page.clock.runFor(1100);
  await expect
    .poll(async () => (await overview(page)).active_ticket?.id)
    .not.toBe(first.id);
  const second = (await overview(page)).active_ticket!;
  await expect(liveTitle(page)).toHaveText(second.question.prompt);
  await swipe(page, liveTitle(page), "left");
  await expect(review(page)).toContainText(q1.explanation);
  const before = await overview(page);
  await page.clock.runFor(3000);
  await expect(review(page)).toBeVisible();
  await swipe(page, review(page).getByRole("heading"), "right");
  await expect(liveTitle(page)).toHaveText(second.question.prompt);
  const after = await overview(page);
  expect(after.active_ticket?.id).toBe(before.active_ticket?.id);
  expect(after.daily_used).toBe(before.daily_used);
  expect(after.me?.rating).toBe(before.me?.rating);
  // The browser clock advances locally; the server's one-second ranked guard
  // still uses wall time. Wait for that actual eligibility before submitting.
  await expect.poll(() => Date.now() - second.issued_at).toBeGreaterThan(1050);
  const q2 = await chooseLadder(page, second, false);
  await page.getByRole("button", { name: "继续", exact: true }).click();
  await expect
    .poll(async () => (await overview(page)).active_ticket?.id)
    .not.toBe(second.id);
  const third = (await overview(page)).active_ticket!;
  await expect(liveTitle(page)).toHaveText(third.question.prompt);
  await swipe(page, liveTitle(page), "left");
  await expect(review(page)).toContainText(q2.explanation);
  await expect(review(page)).toContainText("待巩固");
  await page.screenshot({
    path: "artifacts/ladder-swipe-review-mobile.png",
    fullPage: true,
  });
  await swipe(page, review(page).getByRole("heading"), "left");
  await expect(review(page)).toContainText(q1.explanation);
  expect((await overview(page)).me?.rating).toBe(before.me?.rating);
});

test("ladder history preserves partially placed ordering words", async ({
  page,
}) => {
  await login(page, "804");
  await finishWeek(page.request);
  await page.clock.install();
  const first = (await (
    await page.request.post("/api/ladder/next", {
      data: { pool: "core", mode: "practice" },
    })
  ).json()) as LadderTicket;
  await page.goto("/ladder");
  await chooseLadder(page, first, false);
  await page.getByRole("button", { name: "换题池", exact: true }).click();
  await page.getByRole("button", { name: /拓展挑战/ }).click();
  async function next(label: string) {
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/ladder/next") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: label, exact: true }).click();
    const result = await response;
    expect(result.status()).toBe(200);
    const ticket = (await result.json()) as LadderTicket;
    await expect(liveTitle(page)).toHaveText(ticket.question.prompt);
    return ticket;
  }
  let ticket = await next("开始挑战");
  const poolSize = bank.questions.filter((q) => q.pool === "extension").length;
  for (let n = 0; ticket.question.type !== "order" && n < poolSize; n++) {
    await chooseLadder(page, ticket, false);
    ticket = await next("继续");
  }
  if (ticket.question.type !== "order") throw Error("Expected extension order");
  const token = page.locator(".token-bank button:not(:disabled)").first();
  const word = await token.innerText();
  await token.click();
  await expect(page.locator(".answer-slot .word-token")).toHaveText([word]);
  await swipe(page, liveTitle(page), "left");
  await expect(review(page)).toBeVisible();
  await swipe(page, review(page).getByRole("heading"), "right");
  await expect(page.locator(".answer-slot .word-token")).toHaveText([word]);
  expect((await overview(page)).active_ticket?.id).toBe(ticket.id);
});
