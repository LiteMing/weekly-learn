import { expect, test, type APIRequestContext } from "@playwright/test";
import rawWeek from "../../content/demo-week.json" with { type: "json" };
import bank from "../../content/ladder-bank.json" with { type: "json" };
import { weekSchema } from "../../shared/content";
import type { LadderTicket } from "../../shared/ladder";
import { finishMemory, finishWeek } from "../helpers/learning-path";

test.skip(Boolean(process.env.VPS_BASE_URL), "uses the local fixture");

async function createStudents(request: APIRequestContext, ...ids: string[]) {
  const login = await request.post("/api/auth/login", {
    data: { role: "teacher", password: "Local-test-teacher-2026!" },
  });
  expect(login.ok()).toBe(true);
  const roster = await request.post("/api/teacher/roster", {
    data: ids.map((id) => ({ id, alias: `星币测试 ${id}`, pin: "829371" })),
  });
  expect(roster.status()).toBe(201);
}

async function loginStudent(request: APIRequestContext, id: string) {
  const login = await request.post("/api/auth/login", {
    data: { role: "student", id, pin: "829371" },
  });
  expect(login.ok()).toBe(true);
}

test("credits ladder answers once, updates the phone header, and isolates balances", async ({
  request: teacher,
  page,
  browser,
}) => {
  const request = page.request;
  expect((await request.get("/api/wallet")).status()).toBe(401);
  await createStudents(teacher, "999982", "999983");
  await loginStudent(request, "999982");
  await finishWeek(request);
  const issued = await request.post("/api/ladder/next?incremental=1", {
    data: { pool: "core", mode: "ranked" },
  });
  expect(issued.ok()).toBe(true);
  const ticket: LadderTicket = await issued.json();
  const answer = bank.questions.find(
    (question) => question.id === ticket.question.id,
  )?.answer;
  expect(typeof answer).toBe("string");
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/ladder");
  await expect(page.getByRole("button", { name: /星币余额 50/ })).toBeVisible();
  const submission = page.waitForResponse((response) =>
    response.url().endsWith("/api/answer-sync"),
  );
  await page
    .locator(".option")
    .filter({ has: page.getByText(answer as string, { exact: true }) })
    .click();
  const response = await submission;
  const receipt = await response.json();
  expect(receipt.wallet.balance).toBe(71);
  const balance = page.getByRole("button", { name: /星币余额 71/ });
  await expect(balance).toBeInViewport({ ratio: 1 });
  const header = page.locator(".header-inner");
  expect(await header.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(
    320,
  );
  await balance.click();
  await page.getByRole("button", { name: "星币明细", exact: true }).click();
  const ledger = page.getByRole("dialog", { name: "星币明细" });
  await expect(ledger.getByRole("listitem")).toHaveCount(3);
  await expect(ledger).toContainText("今日首次答对天梯题");
  await expect(ledger).toContainText("+20");
  await expect(ledger).toContainText("天梯答对");
  const replay = await request.post("/api/answer-sync", {
    data: response.request().postDataJSON(),
  });
  expect(await replay.json()).toMatchObject({
    wallet: receipt.wallet,
    receipts: [{ status: 200, data: { replayed: true } }],
  });
  await page.reload();
  await expect(balance).toBeVisible();

  const another = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    await loginStudent(another.request, "999983");
    expect(
      await (await another.request.get("/api/wallet")).json(),
    ).toMatchObject({ wallet: { balance: 0 }, entries: [] });
  } finally {
    await another.close();
  }
});

test("awards either the perfect first pass or complete correction for a week", async ({
  request,
}) => {
  await createStudents(request, "999984", "999985");
  const week = weekSchema.parse(rawWeek);
  const questions = [...week.stage1_base, ...week.stage2_grammar];
  async function submit(
    account: string,
    question: (typeof questions)[number],
    answer = question.answer,
  ) {
    const response = await request.post("/api/answer-sync", {
      data: {
        account,
        operations: [
          {
            id: crypto.randomUUID(),
            endpoint: "/answer?incremental=1",
            body: {
              week_id: week.week_id,
              question_id: question.id,
              answer,
              duration_ms: 4500,
            },
          },
        ],
      },
    });
    expect(response.ok()).toBe(true);
    const result = await response.json();
    expect(result.receipts[0].status, JSON.stringify(result)).toBe(200);
    return result;
  }
  await loginStudent(request, "999984");
  await finishMemory(request);
  for (const question of questions) await submit("999984", question);
  expect(await (await request.get("/api/wallet")).json()).toMatchObject({
    wallet: { balance: 50 },
    entries: [{ kind: "weekly_perfect", amount: 50 }],
  });
  await loginStudent(request, "999985");
  await finishMemory(request);
  const [first, ...rest] = questions;
  if (first.type !== "choice") throw new Error("Expected a choice question");
  await submit(
    "999985",
    first,
    first.options.find((option) => option !== first.answer)!,
  );
  await submit("999985", first);
  for (const question of rest) await submit("999985", question);
  expect(await (await request.get("/api/wallet")).json()).toMatchObject({
    wallet: { balance: 30 },
    entries: [{ kind: "weekly_corrected", amount: 30 }],
  });
});
