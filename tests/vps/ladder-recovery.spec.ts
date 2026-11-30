import { expect, test, type Page } from "@playwright/test";
import type { LadderOverview, LadderTicket } from "../../shared/ladder";
import bank from "../../content/ladder-bank.json" with { type: "json" };

test.skip(Boolean(process.env.VPS_BASE_URL), "uses the local fixture");

async function openTicket(page: Page) {
  await page.request.post("/api/auth/demo", { data: {} });
  const response = await page.request.post("/api/ladder/next?incremental=1", {
    data: { pool: "core", mode: "ranked" },
  });
  expect(response.ok()).toBe(true);
  const ticket: LadderTicket = await response.json();
  expect(ticket.server_now).toBeGreaterThanOrEqual(ticket.issued_at);
  return ticket;
}

const overview = /\/api\/ladder$/;
const nextTicket = /\/api\/ladder\/next\?incremental=1$/;

test("checks an elapsed timer and resumes the same valid ticket", async ({
  page,
}) => {
  const initial = await openTicket(page);
  await page.clock.setFixedTime(Date.now() + 24 * 60 * 60 * 1000);
  let first = true;
  let checked = false;
  let requests = 0;
  await page.route(nextTicket, async (route) => {
    requests++;
    await expect(
      page.getByRole("dialog", { name: "正在核对题目" }),
    ).toBeVisible();
    checked = true;
    await route.continue();
  });
  await page.route(overview, async (route) => {
    if (!first) return route.continue();
    first = false;
    const response = await route.fetch();
    const data: LadderOverview = await response.json();
    data.active_ticket!.expires_at = data.active_ticket!.server_now! + 1000;
    return route.fulfill({ response, json: data });
  });

  await page.goto("/ladder");
  await expect(page.locator(".question-prompt")).toHaveText(
    initial.question.prompt,
  );
  await expect.poll(() => checked).toBe(true);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".option").first()).toBeEnabled();
  await expect(page.locator(".question-prompt")).toHaveText(
    initial.question.prompt,
  );
  expect(requests).toBe(1);
});

for (const retry of ["manual", "online"] as const) {
  test(`replaces an ended ticket after a failed check and ${retry} retry`, async ({
    page,
  }) => {
    const initial = await openTicket(page);
    let failCheck = false;
    let first = true;
    await page.route(overview, async (route) => {
      if (!first) return route.continue();
      first = false;
      const response = await route.fetch();
      const data: LadderOverview = await response.json();
      data.active_ticket!.expires_at = data.active_ticket!.server_now! + 1200;
      await route.fulfill({ response, json: data });
    });
    await page.route(nextTicket, (route) =>
      failCheck ? route.abort("internetdisconnected") : route.continue(),
    );
    await page.goto("/ladder");
    await expect(page.locator(".question-prompt")).toHaveText(
      initial.question.prompt,
    );
    failCheck = true;
    const card = page.getByRole("dialog", { name: "暂时无法继续" });
    await expect(card).toBeVisible();
    await expect(card.getByRole("button", { name: "返回题池" })).toBeEnabled();
    await page.request.post("/api/ladder/abandon", {
      data: { ticket_id: initial.id },
    });
    failCheck = false;
    const issued = page.waitForResponse((r) => nextTicket.test(r.url()));
    if (retry === "manual")
      await card.getByRole("button", { name: "重新连接" }).click();
    else await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const ticket: LadderTicket = await (await issued).json();
    expect(ticket.id).not.toBe(initial.id);
    await expect(card).toHaveCount(0);
    await expect(page.locator(".question-prompt")).toHaveText(
      ticket.question.prompt,
    );
    await expect(page.locator(".option").first()).toBeEnabled();
  });
}

test("a server rejection rechecks and offers a usable question automatically", async ({
  page,
}) => {
  const initial = await openTicket(page);
  await page.goto("/ladder");
  await expect(page.locator(".question-prompt")).toHaveText(
    initial.question.prompt,
  );
  await page.request.post("/api/ladder/abandon", {
    data: { ticket_id: initial.id },
  });
  const issued = page.waitForResponse((r) => nextTicket.test(r.url()));
  await page.locator(".option").first().click();
  const ticket: LadderTicket = await (await issued).json();
  expect(ticket.id).not.toBe(initial.id);
  await expect(page.locator(".question-prompt")).toHaveText(
    ticket.question.prompt,
  );
  await expect(page.locator(".option").first()).toBeEnabled();
});

test("a correct answer loads the next question from the same response", async ({
  page,
}) => {
  const initial = await openTicket(page);
  await page.goto("/ladder");
  const correct = bank.questions.find(
    (q) => q.id === initial.question.id,
  )?.answer;
  expect(typeof correct).toBe("string");
  let extraReads = 0;
  await page.route(nextTicket, (route) => {
    extraReads++;
    return route.abort("internetdisconnected");
  });
  const receipt = page.waitForResponse((r) =>
    r.url().endsWith("/api/answer-sync"),
  );
  await page
    .locator(".option")
    .filter({ has: page.getByText(correct as string, { exact: true }) })
    .click();
  const payload = await (await receipt).json();
  const next: LadderTicket = payload.receipts[0].data.next_ticket;
  expect(next.id).not.toBe(initial.id);
  await expect(page.locator(".question-prompt")).toHaveText(
    next.question.prompt,
  );
  await expect(page.locator(".option").first()).toBeEnabled();
  expect(extraReads).toBe(0);
});
