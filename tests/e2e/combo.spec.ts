import { expect, test, type Page } from "@playwright/test";
import rawBank from "../../content/ladder-bank.json" with { type: "json" };
import {
  comboScore,
  ladderBankSchema,
  type LadderAnswer,
  type LadderOverview,
} from "../../shared/ladder";
import { finishWeek } from "../helpers/learning-path";

const bank = ladderBankSchema.parse(rawBank);
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
test.afterEach(async ({ page }) => {
  const me = await page.request.get("/api/auth/me");
  if (!me.ok()) return;
  const user = await me.json();
  if (["941", "942"].includes(user.id))
    expect(
      (await page.request.post("/api/ladder/leave", { data: {} })).status(),
    ).toBe(200);
});
test.beforeAll(async ({ playwright }) => {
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
          data: ["941", "942"].map((id) => ({
            id,
            alias: `连击${id}`,
            pin: "583729",
          })),
        })
      ).status(),
    ).toBe(201);
  } finally {
    await teacher.dispose();
  }
});
async function login(page: Page, id: string) {
  expect(
    (
      await page.request.post("/api/auth/login", {
        data: { role: "student", id, pin: "583729" },
      })
    ).status(),
  ).toBe(200);
  await finishWeek(page.request);
  await page.goto("/ladder");
}
async function choose(page: Page, correct = true) {
  const before = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  const ticket = before.active_ticket!;
  const q = bank.questions.find((q) => q.id === ticket.question.id)!;
  if (q.type !== "choice" || ticket.question.type !== "choice")
    throw Error("Expected a core choice");
  const value = correct
    ? q.answer
    : q.options.find((option) => option !== q.answer)!;
  const pending = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/ladder/answer") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("group", { name: "天梯答案选项" })
    .getByRole("button", {
      name: `${String.fromCharCode(65 + ticket.question.options.indexOf(value))} ${value}`,
      exact: true,
    })
    .click();
  const response = await pending;
  expect(response.status()).toBe(200);
  return { ticket, result: (await response.json()) as LadderAnswer };
}
async function waitNext(page: Page, id: string) {
  await expect
    .poll(async () => {
      const data = (await (
        await page.request.get("/api/ladder")
      ).json()) as LadderOverview;
      return Boolean(data.active_ticket && data.active_ticket.id !== id);
    })
    .toBe(true);
  await expect(page.getByRole("region", { name: "天梯练习题" })).toBeVisible();
}

test("arena scores real combo bonuses, celebrates five answers, preserves reload and resets a mistake", async ({
  page,
}) => {
  await login(page, "941");
  await expect(page.getByRole("region", { name: "天梯概览" })).toContainText(
    "青铜探险家",
  );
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
    path: "artifacts/ladder-arena-ready.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "开始挑战", exact: true }).click();
  let total = 0;
  for (let streak = 1; streak <= 5; streak++) {
    const { ticket, result } = await choose(page);
    const reward = comboScore(10, streak);
    total += reward.score;
    expect(result).toMatchObject({ ...reward, streak });
    await expect(page.getByTestId("arena-score")).toHaveText(String(total));
    await expect(
      page.getByTestId("ladder-combo").locator(".arena-combo-count strong"),
    ).toHaveText(String(streak));
    await expect(page.getByRole("status")).toContainText(
      `+${reward.score} 天梯分`,
    );
    if (streak === 5) {
      await expect(page.getByTestId("ladder-celebration")).toHaveAttribute(
        "data-kind",
        "milestone",
      );
      await expect(page.locator(".celebration-confetti")).toHaveCount(24);
      await page.screenshot({
        path: "artifacts/ladder-arena-combo.png",
        fullPage: true,
      });
    }
    await waitNext(page, ticket.id);
    if (streak === 2) {
      await page.reload();
      await expect(
        page.getByTestId("ladder-combo").locator(".arena-combo-count strong"),
      ).toHaveText("2");
      const state = (await (
        await page.request.get("/api/ladder")
      ).json()) as LadderOverview;
      expect(state.active_ticket?.potential_score).toBe(14);
    }
  }
  const { result } = await choose(page, false);
  expect(result).toMatchObject({ score: 0, streak: 0, previous_streak: 5 });
  await expect(page.getByRole("status")).toContainText("连击已重置");
  await expect(page.getByTestId("arena-score")).toHaveText(String(total));
  await expect(
    page.getByTestId("ladder-combo").locator(".arena-combo-count strong"),
  ).toHaveText("0");
});

test("the unified scoring flow respects reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await login(page, "942");
  await page.getByRole("button", { name: "开始挑战", exact: true }).click();
  for (let n = 1; n <= 5; n++) {
    const { ticket, result } = await choose(page);
    expect(result).toMatchObject({ ...comboScore(10, n), streak: n });
    if (n === 5) {
      await expect(page.getByTestId("ladder-celebration")).toHaveAttribute(
        "data-kind",
        "milestone",
      );
      expect(
        await page
          .locator(".celebration-confetti")
          .first()
          .evaluate((element) => getComputedStyle(element).display),
      ).toBe("none");
      expect(
        await page
          .locator(".celebration-pill")
          .evaluate((element) => getComputedStyle(element).animationName),
      ).toBe("none");
    }
    await waitNext(page, ticket.id);
  }
  const data = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(data.combo.practice).toEqual({ current: 0, best: 0 });
  expect(data.combo.ranked).toEqual({ current: 5, best: 5 });
  expect(data.me?.rating).toBe(70);
});
