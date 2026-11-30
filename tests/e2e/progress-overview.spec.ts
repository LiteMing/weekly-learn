import { expect, test } from "@playwright/test";
import rawBank from "../../content/ladder-bank.json" with { type: "json" };
import { weekSchema, type Week } from "../../shared/content";
import type { ColumnSummary } from "../../shared/columns";
import type { LadderTicket } from "../../shared/ladder";
import type { StudySummary } from "../../shared/types";
import { finishWeek } from "../helpers/learning-path";

test.use({ extraHTTPHeaders: { "cf-connecting-ip": "e2e-progress-overview" } });

test("review shows real question, score, word and unseen-column totals before the secondary links", async ({
  page,
  playwright,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-progress-overview-teacher" },
  });
  let week!: Week;
  try {
    expect(
      (
        await teacher.post("/api/auth/login", {
          data: { role: "teacher", password: "replace-with-a-private-local-password" },
        })
      ).status(),
    ).toBe(200);
    // Another scenario may have published a week; use that checked content.
    week = weekSchema.parse(
      await (await teacher.get("/api/teacher/content")).json(),
    );
    expect(
      (
        await teacher.post("/api/teacher/roster", {
          data: [{ id: "910101", alias: "概览海獭", pin: "583729" }],
        })
      ).status(),
    ).toBe(201);
  } finally {
    await teacher.dispose();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("学号", { exact: true }).fill("910101");
  await page.getByLabel("学习口令", { exact: true }).fill("583729");
  await page.getByRole("button", { name: "进入本周学习", exact: true }).click();
  await expect(page).toHaveURL(/\/memory$/);
  const initial = (await (
    await page.request.get("/api/review/summary")
  ).json()) as StudySummary;
  expect(initial.questions.total).toBe(0);
  expect(initial.ladder.score).toBe(0);
  expect(initial.words).toBe(0);
  expect(initial.columns.unseen).toBe(initial.columns.total);
  await finishWeek(page.request, week);
  const answered = week.stage1_base.length + week.stage2_grammar.length + 1;
  const issued = await page.request.post("/api/ladder/next", {
    data: { pool: "core", mode: "ranked" },
  });
  expect(issued.status()).toBe(200);
  const ticket = (await issued.json()) as LadderTicket;
  const question = rawBank.questions.find((q) => q.id === ticket.question.id)!;
  await expect.poll(() => Date.now() - ticket.issued_at).toBeGreaterThan(1050);
  expect(
    (
      await page.request.post("/api/ladder/answer", {
        data: { ticket_id: ticket.id, answer: question.answer },
      })
    ).status(),
  ).toBe(200);
  await page.goto("/progress");
  const overview = page.getByRole("region", { name: "学习概览", exact: true });
  await expect(overview).toBeVisible();
  await expect(page.getByTestId("study-summary-questions")).toContainText(
    `${answered}题`,
  );
  await expect(page.getByTestId("study-summary-ladder")).toContainText("10分");
  await expect(page.getByTestId("study-summary-words")).toContainText("10词");
  await expect(page.getByTestId("study-summary-columns")).toContainText(
    `${initial.columns.total}个`,
  );
  const before = (await (
    await page.request.get("/api/review/summary")
  ).json()) as StudySummary;
  // Viewing the catalog does not mark a column as read; entering its lesson does.
  const catalog = (await (await page.request.get("/api/columns")).json()) as {
    columns: ColumnSummary[];
  };
  expect(catalog.columns.length).toBe(initial.columns.total);
  expect(
    (await (await page.request.get("/api/review/summary")).json()).columns
      .unseen,
  ).toBe(initial.columns.total);
  await page.getByRole("link", { name: "学习专栏", exact: true }).click();
  await page.locator(".column-catalog-item").first().click();
  await expect(page).toHaveURL(/\/columns\/.+\/lessons\//);
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/review/summary")).json()).columns
          .unseen,
    )
    .toBe(initial.columns.total - 1);
  await page.getByRole("link", { name: "学习回顾", exact: true }).click();
  await expect(page.getByTestId("study-summary-columns")).toContainText(
    `${initial.columns.total - 1}个`,
  );
  const after = (await (
    await page.request.get("/api/review/summary")
  ).json()) as StudySummary;
  expect(after.questions).toEqual(before.questions);
  expect(after.words).toBe(before.words);
  expect(after.ladder).toEqual(before.ladder);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(overview).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const summaryBounds = await overview.boundingBox();
    const toolsBounds = await page
      .getByRole("navigation", { name: "学习资料与回顾" })
      .boundingBox();
    expect(summaryBounds!.y + summaryBounds!.height).toBeLessThanOrEqual(
      toolsBounds!.y,
    );
    await page.screenshot({
      path: `artifacts/progress-overview-${width}.png`,
      fullPage: true,
    });
  }
  await page.reload();
  await expect(page.getByTestId("study-summary-questions")).toContainText(
    `${answered}题`,
  );
  await expect(page.getByTestId("study-summary-columns")).toContainText(
    `${initial.columns.total - 1}个`,
  );
  expect(errors).toEqual([]);
});
