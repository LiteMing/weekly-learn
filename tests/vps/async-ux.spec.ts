import { expect, test, type APIRequestContext } from "@playwright/test";
import rawWeek from "../../content/demo-week.json" with { type: "json" };
import bank from "../../content/ladder-bank.json" with { type: "json" };
import { weekSchema } from "../../shared/content";
import type { ColumnDetail, ColumnLessonResponse } from "../../shared/columns";
import type { LadderOverview } from "../../shared/ladder";
import type { MemoryResponse } from "../../shared/memory";
import { finishWeek } from "../helpers/learning-path";

test.skip(Boolean(process.env.VPS_BASE_URL), "disposable local fixture only");

async function createStudents(request: APIRequestContext, ...ids: string[]) {
  const login = await request.post("/api/auth/login", {
    data: { role: "teacher", password: "Local-test-teacher-2026!" },
  });
  expect(login.ok()).toBe(true);
  const roster = await request.post("/api/teacher/roster", {
    data: ids.map((id) => ({ id, alias: `异步测试 ${id}`, pin: "829371" })),
  });
  expect(roster.status()).toBe(201);
}

async function loginStudent(request: APIRequestContext, id: string) {
  const login = await request.post("/api/auth/login", {
    data: { role: "student", id, pin: "829371" },
  });
  expect(login.ok()).toBe(true);
}

test("memory cards keep options stable during sync, unlock immediately at target, and weekly/ladder grade at 0ms", async ({
  request: teacher,
  page,
  context,
}) => {
  await createStudents(teacher, "999971");
  await loginStudent(page.request, "999971");
  await page.setViewportSize({ width: 390, height: 844 });

  // 1. Memory cards: stable options during background sync + immediate flush on unlock card
  await page.goto("/memory");
  const front = page.getByTestId("memory-card");
  await expect(front).toBeVisible();
  const deck = (await (
    await page.request.get("/api/memory")
  ).json()) as MemoryResponse;

  let syncCount = 0;
  await page.route("**/api/answer-sync", async (route) => {
    syncCount++;
    await new Promise((resolve) => setTimeout(resolve, 900));
    try {
      await route.continue();
    } catch {}
  });

  // Answer card 0 so the 3s batch timer starts, then read card 1 options BEFORE and AFTER batch sync resolves.
  await front.getByRole("button", { name: deck.cards[0].zh, exact: true }).click();
  await expect(front).toContainText(deck.cards[1].en);
  const optionLocator = front.locator(".meaning-options button");
  const optionsBefore = await optionLocator.allInnerTexts();
  await expect.poll(() => syncCount, { timeout: 6000 }).toBe(1);
  // Wait long enough for the 900ms delayed sync response to apply setData
  await page.waitForTimeout(1200);
  const optionsAfter = await optionLocator.allInnerTexts();
  expect(optionsAfter).toEqual(optionsBefore);

  // Answer cards 1..9 quickly; the 10th card (index 9) hits required=10 and must flush immediately without a 3s wait.
  await page.unroute("**/api/answer-sync");
  const countBeforeUnlock = syncCount;
  for (let i = 1; i < 9; i++) {
    await expect(front).toContainText(deck.cards[i].en);
    await front
      .getByRole("button", { name: deck.cards[i].zh, exact: true })
      .click();
  }
  await expect(front).toContainText(deck.cards[9].en);
  const startedAt = Date.now();
  const unlockSync = page.waitForResponse((r) =>
    r.url().endsWith("/api/answer-sync"),
  );
  await front
    .getByRole("button", { name: deck.cards[9].zh, exact: true })
    .click();
  await unlockSync;
  expect(Date.now() - startedAt).toBeLessThan(2000);
  await expect(
    page.getByRole("link", { name: "开始做题", exact: true }),
  ).toBeVisible();
  expect(syncCount).toBeGreaterThanOrEqual(countBeforeUnlock);

  // 2. Weekly ordinary exercise: 0ms grading under 1500ms slow network + offline reload replay
  await page.getByRole("link", { name: "开始做题", exact: true }).click();
  const week = weekSchema.parse(rawWeek);
  const rawWeekPayload = await (await page.request.get("/api/week")).json();
  expect(rawWeekPayload.week.stage1_base[0]).not.toHaveProperty("answer");
  expect(JSON.stringify(rawWeekPayload.week)).not.toMatch(
    /"(?:answer|explanation|scaffold_hint)":/,
  );

  const q0 = week.stage1_base[0];
  if (q0.type !== "choice") throw new Error("Expected choice q0");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    q0.prompt.split("\n")[0],
  );
  let delayedWeeklyRequests = 0;
  await page.route("**/api/answer-sync", async (route) => {
    delayedWeeklyRequests++;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    try {
      await route.continue();
    } catch {}
  });

  const q0SyncDone = page.waitForResponse((r) =>
    r.url().endsWith("/api/answer-sync"),
  );
  const clickStart = Date.now();
  await page
    .getByRole("group", { name: "答案选项" })
    .getByRole("button", {
      name: `${String.fromCharCode(65 + q0.options.indexOf(q0.answer))} ${q0.answer}`,
      exact: true,
    })
    .click();
  await expect(page.getByRole("status")).toContainText("答对了");
  expect(Date.now() - clickStart).toBeLessThan(400);

  // Wait for q0 auto-advance to q1 while the delayed sync is still in-flight,
  // then let that in-flight sync settle cleanly before unrouting and going offline.
  const q1 = week.stage1_base[1];
  const q2 = week.stage1_base[2];
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    q1.prompt.split("\n")[0],
  );
  await q0SyncDone;
  await page.unroute("**/api/answer-sync");
  await context.setOffline(true);
  if (q1.type !== "choice") throw new Error("Expected choice q1");
  await page
    .getByRole("group", { name: "答案选项" })
    .getByRole("button", {
      name: `${String.fromCharCode(65 + q1.options.indexOf(q1.answer))} ${q1.answer}`,
      exact: true,
    })
    .click();
  await expect(page.getByRole("status")).toContainText("答对了");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    q2.prompt.split("\n")[0],
  );
  if (q2.type !== "cloze") throw new Error("Expected cloze q2");
  for (const [gap, word] of q2.answer.entries()) {
    await page
      .getByRole("group", { name: `第 ${gap + 1} 空选项` })
      .getByRole("button", { name: word, exact: true })
      .click();
  }
  await expect(page.getByRole("status")).toContainText("答对了");
  await expect(page.getByLabel("作答同步")).toContainText("离线暂存");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const logoutBox = await page
    .getByRole("button", { name: "退出登录" })
    .boundingBox();
  expect(logoutBox).not.toBeNull();
  expect(logoutBox!.x + logoutBox!.width).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: "artifacts/async-ux-weekly-mobile.png",
    fullPage: true,
  });

  // Drop first sync receipt on reconnect, then verify retry settles all 3 questions cleanly
  let droppedFirst = false;
  await context.route("**/api/answer-sync", async (route) => {
    if (!droppedFirst) {
      droppedFirst = true;
      await route.fetch();
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  await context.setOffline(false);
  await expect
    .poll(
      async () =>
        ((await (await page.request.get("/api/week")).json()).progress as unknown[])
          .length,
      { timeout: 10000 },
    )
    .toBe(3);
  await context.unroute("**/api/answer-sync");
  expect(delayedWeeklyRequests).toBeGreaterThanOrEqual(1);

  // 3. Official Ladder: 0ms grading + wrong answer pre-issued next_ticket
  await finishWeek(page.request, week);
  await page.goto("/ladder");
  await page.getByRole("button", { name: "开始挑战", exact: true }).click();
  await expect(page.getByRole("region", { name: "天梯练习题" })).toBeVisible();
  const initialOverview = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  const t1 = initialOverview.active_ticket!;
  expect(t1.question).not.toHaveProperty("answer");
  const qLadder1 = bank.questions.find((q) => q.id === t1.question.id)!;
  if (
    qLadder1.type !== "choice" ||
    t1.question.type !== "choice" ||
    typeof qLadder1.answer !== "string"
  )
    throw new Error("Expected core choice");

  let nextCalls = 0;
  await page.route("**/api/ladder/next*", async (route) => {
    nextCalls++;
    await route.continue();
  });
  await page.route("**/api/answer-sync", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    try {
      await route.continue();
    } catch {}
  });

  const t1SyncDone = page.waitForResponse((r) =>
    r.url().endsWith("/api/answer-sync"),
  );
  const ladderStart = Date.now();
  await page
    .getByRole("group", { name: "天梯答案选项" })
    .getByRole("button", {
      name: `${String.fromCharCode(65 + t1.question.options.indexOf(qLadder1.answer))} ${qLadder1.answer}`,
      exact: true,
    })
    .click();
  await expect(page.getByRole("status")).toContainText("+10 天梯分");
  expect(Date.now() - ladderStart).toBeLessThan(400);
  await expect(page.getByTestId("arena-score")).toHaveText("10");

  // Wait for t2 to appear automatically, then wait for t1 sync so wrongSyncDone waits strictly for t2
  await expect(page.locator(".ladder-question .question-prompt")).not.toHaveText(
    t1.question.prompt,
  );
  await t1SyncDone;
  const t2Prompt = await page
    .locator(".ladder-question .question-prompt")
    .innerText();
  const qLadder2 = bank.questions.find((q) => q.prompt === t2Prompt)!;
  if (qLadder2.type !== "choice" || !qLadder2.options)
    throw new Error("Expected choice qLadder2");
  const wrongOption = qLadder2.options.find((opt) => opt !== qLadder2.answer)!;
  const wrongSyncDone = page.waitForResponse((r) =>
    r.url().endsWith("/api/answer-sync"),
  );
  const wrongStart = Date.now();
  await page
    .getByRole("group", { name: "天梯答案选项" })
    .locator(".option")
    .filter({ has: page.getByText(wrongOption, { exact: true }) })
    .click();
  const dialog = page.getByRole("dialog", { name: "看看这一处。" });
  await expect(dialog).toBeVisible();
  expect(Date.now() - wrongStart).toBeLessThan(400);
  await wrongSyncDone;
  // Wrong answer pre-issued next_ticket; clicking "继续" advances with 0 /ladder/next calls!
  await dialog.getByRole("button", { name: "继续", exact: true }).click();
  await expect(page.locator(".ladder-question .question-prompt")).not.toHaveText(
    t2Prompt,
  );
  expect(nextCalls).toBe(0);
  const finalOverview = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(finalOverview.me?.rating).toBe(10);
  expect(finalOverview.me?.answered).toBe(2);
  await page.unroute("**/api/ladder/next*");
  await page.unroute("**/api/answer-sync");
});

test("learning columns advance at 0ms without blocking on /visit or /answer-sync", async ({
  request: teacher,
  page,
}) => {
  await createStudents(teacher, "999972");
  await loginStudent(page.request, "999972");
  await page.setViewportSize({ width: 390, height: 844 });

  const detail = (await (
    await page.request.get("/api/columns/english-start")
  ).json()) as ColumnDetail;
  const firstLesson = detail.lessons[0];
  const lessonData = (await (
    await page.request.get(
      `/api/columns/english-start/lessons/${firstLesson.id}?version=${firstLesson.version}`,
    )
  ).json()) as ColumnLessonResponse;
  expect(lessonData.lesson.steps.some((s) => s.kind === "explain")).toBe(true);

  await page.route("**/visit", (route) => route.abort("failed"));
  await page.route("**/api/answer-sync", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    try {
      await route.continue();
    } catch {}
  });

  await page.goto(
    `/columns/english-start/lessons/${firstLesson.id}?version=${firstLesson.version}`,
  );
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    lessonData.lesson.steps[0].title,
  );
  // Failed /visit must NOT show an error box
  await expect(page.getByRole("alert")).toHaveCount(0);

  for (const step of lessonData.lesson.steps) {
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      step.title,
    );
    if (step.kind === "practice") {
      // Find a valid choice or solve from the known column fixture if present; break when reaching practice if needed
      const options = page.getByRole("group", { name: "答案选项" }).locator("button");
      const count = await options.count();
      for (let i = 0; i < count; i++) {
        await options.nth(i).click();
        if (await page.locator(".column-feedback.correct").count()) break;
      }
      await expect(page.locator(".column-feedback.correct")).toBeVisible();
    } else {
      const start = Date.now();
      const label =
        step.kind === "paper"
          ? "练好了"
          : step.kind === "listen"
            ? "跟读过了"
            : "继续";
      await page.getByRole("button", { name: label, exact: true }).click();
      expect(Date.now() - start).toBeLessThan(400);
    }
  }
  await expect(page).toHaveURL(
    new RegExp(`/lessons/${detail.lessons[1].id}\\?`),
    { timeout: 10000 },
  );
  if (lessonData.next_lesson) {
    await expect(page.locator(".column-lesson-caption")).toContainText(
      detail.lessons[1].title,
    );
  }
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.unroute("**/visit");
  await page.unroute("**/api/answer-sync");
});
