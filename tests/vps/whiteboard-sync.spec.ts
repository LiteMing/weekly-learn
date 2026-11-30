import { expect, test } from "@playwright/test";
import bank from "../../content/whiteboard-ladder.json" with { type: "json" };
import type { SyncOperation } from "../../shared/answer-sync";

test.use({
  viewport: { width: 1920, height: 1080 },
  isMobile: false,
  deviceScaleFactor: 1,
  hasTouch: true,
});

test("three whiteboard panes grade and advance offline, then sync once per attempt", async ({
  page,
  context,
}) => {
  test.skip(Boolean(process.env.VPS_BASE_URL), "disposable local fixture only");
  let paneLearningPathCalls = 0;
  context.on("request", (req) => {
    if (
      req.url().includes("/api/learning-path") &&
      req.headers()["x-whiteboard-panel"]
    ) {
      paneLearningPathCalls++;
    }
  });
  await page.goto("/");
  await page.getByRole("button", { name: "体验演示" }).click();
  await page.getByRole("link", { name: "多人刷题" }).click();
  await page.getByRole("button", { name: "3 人", exact: true }).click();
  const pane = (slot: number) =>
    page.frameLocator(`iframe[title="${slot}号学习页面"]`);
  const prompt = (slot: number) =>
    pane(slot).locator(".ladder-question .question-prompt");
  const score = (slot: number) => pane(slot).getByTestId("arena-score");
  for (const slot of [1, 2, 3]) await expect(prompt(slot)).toBeVisible();
  const room = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem("wl-whiteboard")!).room as string,
  );
  const answer = async (slot: number, correct: boolean) => {
    const text = await prompt(slot).innerText();
    const q = bank.questions.find((question) => question.prompt === text);
    if (!q?.options) throw new Error(`Unknown whiteboard choice: ${text}`);
    const value = correct
      ? q.answer
      : q.options.find((option) => option !== q.answer);
    await pane(slot)
      .locator(".option")
      .filter({
        has: pane(slot).getByText(value as string, { exact: true }),
      })
      .tap();
    return text;
  };
  const readStanding = async (slot: number) =>
    (
      await page.request.get("/api/ladder", {
        headers: { "x-whiteboard-panel": `${room}:${slot}` },
      })
    ).json();

  await context.setOffline(true);
  for (const slot of [1, 2, 3]) {
    const before = await answer(slot, true);
    await expect(pane(slot).locator(".feedback-title")).toContainText(
      "答对了。",
    );
    await expect(score(slot)).toHaveText("10");
    await expect(prompt(slot)).not.toHaveText(before);
  }
  const second = await answer(1, true);
  await expect(prompt(1)).not.toHaveText(second);
  await expect(score(1)).toHaveText("22");
  const wrong = await answer(1, false);
  const card = pane(1).getByRole("dialog", { name: "看看这一处。" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "继续", exact: true }).tap();
  await expect(prompt(1)).not.toHaveText(wrong);
  const before = await answer(1, true);
  await expect(prompt(1)).not.toHaveText(before);
  await expect(score(1)).toHaveText("32");
  expect((await readStanding(1)).me?.answered).toBe(0);

  const batches = await page.evaluate(() => {
    const keys = Object.keys(localStorage).filter((key) =>
      /^wl-answers:v1:whiteboard:.*:item:/.test(key),
    );
    return keys.reduce<Record<string, (SyncOperation & { created: number })[]>>(
      (groups, key) => {
        const account = key.split(":item:")[0].slice("wl-answers:v1:".length);
        (groups[account] ??= []).push(JSON.parse(localStorage.getItem(key)!));
        return groups;
      },
      {},
    );
  });
  expect(
    Object.values(batches)
      .map((queue) => queue.length)
      .sort(),
  ).toEqual([1, 1, 4]);
  let dropReceipt = true;
  await context.route("**/api/answer-sync", async (route) => {
    if (
      dropReceipt &&
      route.request().headers()["x-whiteboard-panel"] === `${room}:1`
    ) {
      // Simulate a response lost after the server has committed the batch.
      await route.fetch();
      await route.abort();
      return;
    }
    await route.continue();
  });
  await context.setOffline(false);
  await expect
    .poll(async () => (await readStanding(1)).me, { timeout: 12000 })
    .toMatchObject({ rating: 32, answered: 4, correct: 3 });
  for (const slot of [2, 3])
    await expect
      .poll(async () => (await readStanding(slot)).me)
      .toMatchObject({
        rating: 10,
        answered: 1,
        correct: 1,
      });
  const account1 = Object.keys(batches).find(
    (account) => batches[account].length === 4,
  )!;
  const cursor = await prompt(1).innerText();
  page.on("dialog", (dialog) => dialog.accept());
  await page.reload();
  await expect(prompt(1)).toHaveText(cursor);
  await expect(score(1)).toHaveText("32");
  dropReceipt = false;
  await expect
    .poll(
      () =>
        page.evaluate(
          (account) =>
            Object.keys(localStorage).filter((key) =>
              key.startsWith(`wl-answers:v1:${account}:item:`),
            ).length,
          account1,
        ),
      { timeout: 12000 },
    )
    .toBe(0);
  const replay = await page.request.post("/api/answer-sync", {
    headers: { "x-whiteboard-panel": `${room}:1` },
    data: { account: account1, operations: batches[account1] },
  });
  expect(replay.ok()).toBe(true);
  expect(
    (await replay.json()).receipts.map(
      (item: { status: number }) => item.status,
    ),
  ).toEqual([200, 200, 200, 200]);
  expect((await readStanding(1)).me).toMatchObject({ rating: 32, answered: 4 });
  await expect(score(1)).toHaveText("32");
  expect(paneLearningPathCalls).toBe(0);
  await page.screenshot({
    path: "artifacts/async-ux-whiteboard-3pane.png",
    fullPage: true,
  });
  expect(
    (
      await page.request.post("/api/ladder/board", {
        data: { pending: [], include_questions: true },
      })
    ).status(),
  ).toBe(403);
  const ordinary = await page.request.post("/api/ladder/next", {
    data: { pool: "core" },
  });
  expect(ordinary.ok()).toBe(true);
  expect((await ordinary.json()).question).not.toHaveProperty("answer");
});
