import { expect, test } from "@playwright/test";
import type { WeekResponse } from "../../shared/types";
import type { Roadmap } from "../../shared/term";
import type { Week } from "../../shared/content";

test("secondary learning calendar previews next-week tasks without changing the active week or student progress", async ({
  page,
  playwright,
  request,
}) => {
  expect((await request.get("/api/calendar")).status()).toBe(401);
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
  });
  let draft!: Week;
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
          data: [{ id: "401", alias: "日历海獭", pin: "583729" }],
        })
      ).status(),
    ).toBe(201);
    draft = await (await teacher.get("/api/teacher/planned-week")).json();
    expect(draft.week_id).toBe("demo-G7-U3-W2");
  } finally {
    await teacher.dispose();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByLabel("学号", { exact: true }).fill("401");
  await page.getByLabel("学习口令", { exact: true }).fill("583729");
  await page.getByRole("button", { name: "进入本周学习", exact: true }).click();
  await expect(page.getByTestId("learning-step-review")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(
    page.getByRole("link", { name: "查看学习日历", exact: true }),
  ).toBeHidden();
  await page.getByText("本周知识与目标", { exact: true }).click();
  const entry = page.getByRole("link", { name: "查看学习日历", exact: true });
  await expect(entry).toBeVisible();
  const beforeResponse = await page.request.get("/api/week");
  expect(beforeResponse.status()).toBe(200);
  const before = (await beforeResponse.json()) as WeekResponse;
  expect(
    await page
      .getByRole("navigation", { name: "主导航" })
      .getByRole("link")
      .count(),
  ).toBe(2);
  await page.screenshot({
    path: "artifacts/calendar-entry-mobile.png",
    fullPage: true,
  });
  await entry.click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(
    page.getByRole("heading", { name: "七年级上册 · 英语", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("learning-step-review")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(
    page.getByTestId("learning-step-week"),
  ).not.toHaveAttribute("aria-current");
  const current = page.getByTestId(`calendar-${before.week.week_id}`);
  const next = page.getByTestId("calendar-demo-G7-U3-W2");
  await expect(current).toContainText("第 8 学习周");
  await expect(current).toContainText("自检已完成 0/10");
  await expect(next).toContainText("第 9 学习周");
  await expect(next).toContainText("下周 · 预置");
  await expect(next).toContainText("Section B");
  await expect(next.getByText("There be 问答", { exact: true })).toBeVisible();
  await expect(next).not.toHaveAttribute("open");
  await next.locator(":scope > summary").click();
  await expect(next).toHaveAttribute("open", "");
  await expect(
    next.getByText("介绍我喜欢的校园角落", { exact: true }),
  ).toBeVisible();
  await expect(next.getByText("4 题", { exact: true })).toHaveCount(2);
  await expect(next.getByText("选做 · 3 句话", { exact: true })).toBeVisible();
  await expect(next).toContainText("发布后开放练习");
  await expect(page.getByText(/待教材核验|尚未核验|用于验证交互/)).toHaveCount(
    0,
  );
  await expect(page.getByText("编排与内容说明", { exact: true })).toHaveCount(
    0,
  );
  const calendar = (await (
    await page.request.get("/api/calendar")
  ).json()) as Roadmap;
  expect(calendar.term?.term_id).toBe("demo-G7-A");
  expect(calendar.current_study_week).toBe(8);
  expect(calendar.weeks).toHaveLength(15);
  expect(calendar.weeks.map((week) => week.status)).toEqual([
    ...Array(7).fill("past"),
    "current",
    "planned",
    ...Array(6).fill("outline"),
  ]);
  // 大纲里还没有题目的周：能看到单元与知识点，但没有任务。
  const first = page.getByTestId("calendar-demo-G7-SU1-W1");
  await expect(first).not.toBeVisible();
  await page.getByText("往期学习 · 7 周", { exact: true }).click();
  await expect(first).toContainText("Starter Unit 1");
  await first.locator(":scope > summary").click();
  await expect(first).toContainText("姓名问答");
  await expect(first.getByRole("link", { name: "去天梯复习" })).toHaveAttribute(
    "href",
    "/ladder",
  );
  await expect(first.getByText("3 题", { exact: true })).toHaveCount(2);
  const outline = page.getByTestId("calendar-outline-10");
  await expect(outline).not.toBeVisible();
  await page.getByText("后续安排 · 6 周", { exact: true }).click();
  await expect(outline).toContainText("第 10 学习周");
  await expect(outline).toContainText("待老师准备");
  await expect(outline).toContainText("Unit 4");
  await outline.locator(":scope > summary").click();
  await expect(outline).toContainText("老师发布后会出现在这里");
  await expect(outline.getByText("这一周的小任务")).toHaveCount(0);
  await expect(
    page.getByRole("img", { name: "学期进度：第 8 周，共 15 周" }),
  ).toBeVisible();
  expect(JSON.stringify(calendar)).not.toMatch(
    /"(?:answer|explanation|scaffold_hint)":/,
  );
  expect((await page.request.get("/api/teacher/planned-week")).status()).toBe(
    403,
  );
  expect(
    (
      await page.request.post("/api/answer", {
        data: {
          week_id: draft.week_id,
          question_id: draft.stage1_base[0].id,
          answer: draft.stage1_base[0].answer,
          duration_ms: 5000,
        },
      })
    ).status(),
  ).toBe(409);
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
    path: "artifacts/learning-calendar-mobile.png",
    fullPage: true,
  });
  await page.reload();
  await expect(page.getByTestId("calendar-demo-G7-U3-W2")).toBeVisible();
  await page.getByRole("link", { name: "返回本周学习", exact: true }).click();
  await expect(page).toHaveURL("http://127.0.0.1:5175/");
  const after = (await (
    await page.request.get("/api/week")
  ).json()) as WeekResponse;
  expect(after.week.week_id).toBe(before.week.week_id);
  expect(after.progress).toEqual(before.progress);
  expect(errors).toEqual([]);
});
