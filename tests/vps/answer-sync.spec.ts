import { test, expect } from "@playwright/test";
import type { MemoryResponse } from "../../shared/memory";
import type { Answer } from "../../shared/answers";
import rawWeek from "../../content/demo-week.json" with { type: "json" };
import bank from "../../content/ladder-bank.json" with { type: "json" };

test("offline cards continue, warn on leaving, and sync together after closing", async ({
  page,
  context,
}) => {
  test.skip(Boolean(process.env.VPS_BASE_URL), "uses the local fixture");
  await page.request.post("/api/auth/login", {
    data: { role: "student", id: "999991", pin: "829371" },
  });
  await page.goto("/memory");
  const front = page.getByTestId("memory-card");
  await expect(front).toBeVisible();
  const deck: MemoryResponse = await (
    await page.request.get("/api/memory")
  ).json();
  await context.setOffline(true);
  for (const card of deck.cards.slice(0, 3)) {
    await expect(front).toContainText(card.en);
    await front.getByRole("button", { name: card.zh, exact: true }).click();
  }
  await expect(front).toContainText(deck.cards[3].en);
  await expect(page.getByLabel("作答同步")).toContainText("离线暂存 3");

  const dialog = page.waitForEvent("dialog");
  const closing = page.close({ runBeforeUnload: true });
  const confirm = await dialog;
  expect(confirm.type()).toBe("beforeunload");
  const closed = page.waitForEvent("close");
  await confirm.accept();
  await closing;
  await closed;

  await context.setOffline(false);
  const reopened = await context.newPage();
  const synchronized = reopened.waitForResponse((response) =>
    response.url().endsWith("/api/answer-sync"),
  );
  await reopened.goto("/memory");
  const response = await synchronized;
  expect(response.request().postDataJSON().operations).toHaveLength(3);
  expect(
    (await response.json()).receipts.map((r: { status: number }) => r.status),
  ).toEqual([200, 200, 200]);
  await expect(reopened.getByTestId("memory-card")).toContainText(
    deck.cards[3].en,
  );
  await expect(reopened.getByLabel("作答同步")).toContainText("进度已同步");
});

test("batch receipts stay tied to the account and do not duplicate results", async ({
  request,
}) => {
  test.skip(Boolean(process.env.VPS_BASE_URL), "uses the local fixture");
  await request.post("/api/auth/demo", { data: {} });
  const deck: MemoryResponse = await (await request.get("/api/memory")).json();
  const card = deck.cards[0];
  const first = {
    id: crypto.randomUUID(),
    endpoint: "/memory/review?incremental=1",
    body: { week_id: deck.week_id, card_id: card.id, meaning: card.zh },
  };
  const send = async (operations: unknown[], account = "900000") =>
    request.post("/api/answer-sync", { data: { account, operations } });
  expect((await send([first], "999991")).status()).toBe(403);
  expect(
    (await send([{ ...first, endpoint: "/teacher/report" }])).status(),
  ).toBe(400);
  const question = rawWeek.stage1_base[0];
  if (question.type !== "choice") throw new Error("Expected choice");
  const weekly = {
    id: crypto.randomUUID(),
    endpoint: "/answer?incremental=1",
    body: {
      week_id: deck.week_id,
      question_id: question.id,
      answer: question.options.find((option) => option !== question.answer),
      duration_ms: 5100,
    },
  };
  const receipt = await (await send([first, weekly])).json();
  expect(
    receipt.receipts.map((item: { status: number }) => item.status),
  ).toEqual([200, 200]);
  const second = {
    ...first,
    id: crypto.randomUUID(),
    body: { ...first.body, meaning: "错误释义" },
  };
  const repeated = await (await send([second, first, weekly])).json();
  expect(repeated.receipts[1].data.status).toBe("again");
  expect(repeated.receipts[1].data.passed_at).toBe(
    receipt.receipts[0].data.passed_at,
  );
  expect(repeated.receipts[2].data.attempt_no).toBe(1);

  const ticket = await (
    await request.post("/api/ladder/next", {
      data: { pool: "core", mode: "ranked" },
    })
  ).json();
  const answer: Answer | undefined = bank.questions.find(
    (q) => q.id === ticket.question.id,
  )?.answer;
  expect(answer).toBeDefined();
  await expect
    .poll(() => Date.now() - ticket.issued_at)
    .toBeGreaterThanOrEqual(1050);
  const ladder = {
    id: crypto.randomUUID(),
    endpoint: "/ladder/answer?incremental=1",
    body: { ticket_id: ticket.id, answer, include_next: true },
  };
  const attempts = await (await send([ladder, ladder])).json();
  expect(attempts.receipts[0].data.standing.me.rating).toBeGreaterThan(0);
  expect(attempts.receipts[1].data.replayed).toBe(true);
  expect(attempts.receipts[0].data.next_ticket.id).not.toBe(ticket.id);
  expect(attempts.receipts[1].data.next_ticket.id).toBe(
    attempts.receipts[0].data.next_ticket.id,
  );
  expect(attempts.receipts[0].data.standing.me.rating).toBe(
    attempts.receipts[1].data.standing.me.rating,
  );
});
