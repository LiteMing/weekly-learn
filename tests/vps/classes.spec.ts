import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import rawWeek from "../../content/demo-week.json" with { type: "json" };
import { finishMemory } from "../helpers/learning-path";

// Local disposable SQLite only. Never create accounts on the public deployment.
test("teacher imports class links, switches isolated rosters and exports only the selected class", async ({
  page,
  browser,
}) => {
  test.skip(Boolean(process.env.VPS_BASE_URL), "local class fixture only");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const login = await page.request.post("/api/auth/login", {
    data: { role: "teacher", password: "Local-test-teacher-2026!" },
  });
  expect(login.ok()).toBe(true);
  await page.goto("/teacher");
  await page.getByRole("link", { name: "周练错题与讲评" }).click();
  await expect(
    page.getByRole("heading", { name: "把反馈，带回课堂。" }),
  ).toBeVisible();
  await expect(page.getByLabel("统计数据范围")).toHaveValue("real");
  const response = await page.request.post("/api/teacher/roster", {
    headers: { origin: new URL(page.url()).origin },
    data: [
      { id: "989701", alias: "示例班 A 测试", pin: "583972" },
      { id: "989801", alias: "示例班 B 测试", pin: "583972" },
    ],
  });
  expect(response.status()).toBe(201);
  const studentContext = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const login = await studentContext.request.post("/api/auth/login", {
      data: { role: "student", id: "989701", pin: "583972" },
    });
    expect(login.status()).toBe(200);
    await finishMemory(studentContext.request);
    const q1 = rawWeek.stage1_base[0],
      q2 = rawWeek.stage1_base[1];
    if (q1.type !== "choice") throw Error("expected a choice fixture");
    for (const [q, answer, duration_ms] of [
      [q1, q1.options.find((answer) => answer !== q1.answer), 4000],
      [q1, q1.answer, 10000],
      [q2, q2.answer, 8000],
    ] as const) {
      const submitted = await studentContext.request.post("/api/answer", {
        data: {
          week_id: rawWeek.week_id,
          question_id: q.id,
          answer,
          duration_ms,
        },
      });
      expect(submitted.status()).toBe(200);
    }
  } finally {
    await studentContext.close();
  }
  expect(
    (
      await page.request.post("/api/teacher/classes", {
        data: {
          schema_version: 1,
          classes: [
            { id: "sample-a", name: "示例班 A" },
            { id: "sample-b", name: "示例班 B" },
          ],
          students: [
            { id: "989701", class_id: "sample-a" },
            { id: "989801", class_id: "sample-b" },
          ],
        },
      })
    ).status(),
  ).toBe(200);
  await expect(
    page.getByRole("button", { name: "班级与账号", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  const scope = page.getByLabel("统计班级", { exact: true });
  await scope.selectOption("sample-a");
  const rows = page.locator(".roster-table-panel tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("示例班 A 测试");
  await expect(rows).not.toContainText("示例班 B 测试");
  await expect(page.getByTestId("first-answer-average")).toHaveText("6.0 秒");
  await page.getByText("逐题耗时", { exact: true }).click();
  const questionTable = page.getByRole("table", { name: "逐题首次作答耗时" });
  await expect(questionTable.locator("tbody tr")).toHaveCount(10);
  await expect(questionTable.locator("tbody tr").first()).toContainText(
    "4.0 秒",
  );
  await expect(questionTable.locator("tbody tr").nth(1)).toContainText(
    "8.0 秒",
  );
  await expect(questionTable.locator("tbody tr").nth(2)).toContainText("—");
  await page
    .getByRole("button", { name: "查看989701号答题用时", exact: true })
    .click();
  const timingDialog = page.getByRole("dialog", {
    name: "989701号 · 示例班 A 测试的答题用时",
  });
  await expect(timingDialog).toBeVisible();
  await expect(timingDialog.getByRole("table").locator("tbody tr")).toHaveCount(
    2,
  );
  await expect(
    timingDialog.getByRole("table").locator("tbody tr").first(),
  ).toContainText("10.0 秒");
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `artifacts/teacher-student-timing-${width}.png`,
      fullPage: true,
    });
  }
  await page.keyboard.press("Escape");
  await expect(timingDialog).not.toBeVisible();
  await page.screenshot({
    path: "artifacts/teacher-question-timing.png",
    fullPage: true,
  });
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出学习记录", exact: true }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toContain("real-sample-a.csv");
  const csv = readFileSync((await download.path())!, "utf8");
  expect(csv).toContain('"示例班 A","989701"');
  expect(csv).not.toContain("989801");
  expect(csv).not.toContain("583972");
  expect(csv).toContain(
    '"首答平均秒","首答中位秒","首答计时题数","首答答对平均秒"',
  );
  expect(csv).toContain('"6.000","6.000","2","8.000"');

  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let markRequested!: () => void;
  const requested = new Promise<void>((resolve) => {
    markRequested = resolve;
  });
  await page.route("**/api/teacher/report?*", async (route) => {
    if (
      new URL(route.request().url()).searchParams.get("class_id") === "sample-b"
    ) {
      markRequested();
      await waiting;
    }
    await route.continue();
  });
  await scope.selectOption("sample-b");
  await requested;
  await expect(page.getByText("正在载入班级反馈…")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "导出学习记录", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("示例班 A 测试", { exact: true })).toHaveCount(0);
  release();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("示例班 B 测试");
  await expect(page.locator(".report-banner")).toContainText("示例班 B");
  await expect(page.getByTestId("first-answer-average")).toHaveText("—");
  await expect(
    page.getByRole("button", { name: "查看989701号答题用时", exact: true }),
  ).toHaveCount(0);
  await page.unroute("**/api/teacher/report?*");

  // A late response from an earlier selection must never replace the new scope.
  let releaseOld!: () => void;
  const oldWaiting = new Promise<void>((resolve) => {
    releaseOld = resolve;
  });
  let oldRequested!: () => void;
  const oldRequest = new Promise<void>((resolve) => {
    oldRequested = resolve;
  });
  await page.route("**/api/teacher/report?*", async (route) => {
    if (
      new URL(route.request().url()).searchParams.get("class_id") === "sample-a"
    ) {
      oldRequested();
      await oldWaiting;
    }
    await route.continue();
  });
  await scope.selectOption("sample-a");
  await oldRequest;
  await scope.selectOption("sample-b");
  await expect(rows).toContainText("示例班 B 测试");
  const oldResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/teacher/report?") &&
      new URL(response.url()).searchParams.get("class_id") === "sample-a",
  );
  releaseOld();
  await oldResponse;
  await expect(rows).toContainText("示例班 B 测试");
  await expect(page.locator(".report-banner")).toContainText("示例班 B");

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `artifacts/teacher-class-${width}.png`,
      fullPage: true,
    });
  }
  expect(errors).toEqual([]);
});
