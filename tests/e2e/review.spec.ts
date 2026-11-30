import { expect, test } from "@playwright/test";
import type { Question, Week } from "../../shared/content";
import type { ReviewResponse, ReviewSummary } from "../../shared/review";
import type { Roadmap, TermPlan } from "../../shared/term";
import type { WeekResponse } from "../../shared/types";
import {
  finishMemory,
  finishWeek,
  finishLadderQuestion,
} from "../helpers/learning-path";

const base = "http://127.0.0.1:5175";
const password = "replace-with-a-private-local-password";
// 登录限流按来源分桶（15 分钟内同一来源的教师登录超过 10 次即拒绝）。整套用例共用
// 一个本地来源，这里声明独立来源，避免新增用例把别的用例挤出限额。只在本地有效：
// 线上该请求头由 Cloudflare 覆盖，客户端无法伪造。
const ownSource = { "cf-connecting-ip": "e2e-review" };
const noOverflow = () => document.documentElement.scrollWidth <= innerWidth;

function wrongAnswer(q: Question) {
  if (q.type === "choice") return q.options.find((o) => o !== q.answer)!;
  if (q.type === "cloze")
    return q.options.map((options, gap) =>
      gap === 0 ? options.find((w) => w !== q.answer[gap])! : q.answer[gap],
    );
  return [...q.answer].reverse();
}

test("a first-attempt mistake returns as a voluntary review in a later week and stays out of the weekly statistics", async ({
  page,
  playwright,
}) => {
  const teacher = await playwright.request.newContext({
    baseURL: base,
    extraHTTPHeaders: ownSource,
  });
  const student = await playwright.request.newContext({ baseURL: base });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    expect(
      (
        await teacher.post("/api/auth/login", {
          data: { role: "teacher", password },
        })
      ).status(),
    ).toBe(200);
    expect(
      (
        await teacher.post("/api/teacher/roster", {
          data: [{ id: "601", alias: "回访松鼠", pin: "246810" }],
        })
      ).status(),
    ).toBe(201);
    const past = (await (
      await teacher.get("/api/teacher/content")
    ).json()) as Week;
    const target = past.stage1_base.find((q) => q.type === "choice")!;
    const other = past.stage1_base.find((q) => q.id !== target.id)!;
    expect(target.type).toBe("choice");
    expect(
      (
        await student.post("/api/auth/login", {
          data: { role: "student", id: "601", pin: "246810" },
        })
      ).status(),
    ).toBe(200);
    await finishMemory(student);
    expect(
      (
        await student.post("/api/answer", {
          data: {
            week_id: past.week_id,
            question_id: target.id,
            answer: wrongAnswer(target),
            duration_ms: 6000,
          },
        })
      ).status(),
    ).toBe(200);
    // 本周的错题不会在本周就变成回访。
    expect(
      ((await (await student.get("/api/review")).json()) as ReviewResponse)
        .items,
    ).toEqual([]);

    // 教师发布后面的一周；旧周内容与作答保留。
    const later: Week = {
      ...past,
      week_id: `review-e2e-${Date.now()}`,
      week_label: "回访验证周",
      ...(past.study_plan
        ? {
            study_plan: {
              ...past.study_plan,
              study_week: past.study_plan.study_week + 1,
            },
          }
        : {}),
    };
    expect(
      (
        await teacher.post("/api/teacher/import", {
          data: { content: later, confirmed: true },
        })
      ).status(),
    ).toBe(201);
    await finishMemory(student);
    const review = (await (
      await student.get("/api/review")
    ).json()) as ReviewResponse;
    expect(review.items).toHaveLength(1);
    expect(review.items[0]).toMatchObject({
      source_week_id: past.week_id,
      tag: target.tag,
      status: "due",
      attempt_no: 0,
    });
    expect(JSON.stringify(review)).not.toMatch(
      /"(?:answer|explanation|scaffold_hint|hint|correct_answer)":/,
    );
    // 不在清单里的题不能借回访接口作答。
    expect(
      (
        await student.post("/api/review/answer", {
          data: { key: `${past.week_id}:${other.id}`, answer: other.answer },
        })
      ).status(),
    ).toBe(404);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.getByLabel("学号", { exact: true }).fill("601");
    await page.getByLabel("学习口令", { exact: true }).fill("246810");
    await page
      .getByRole("button", { name: "进入本周学习", exact: true })
      .click();
    await expect(page.getByRole("region", { name: "本周单元" })).toBeVisible();
    await finishWeek(page.request, later);
    await finishLadderQuestion(page.request);
    const beforeReviewWeek = (await (
      await student.get("/api/week")
    ).json()) as WeekResponse;
    await page.reload();
    await expect(page.getByTestId("review-entry")).toHaveCount(0);
    await page.getByRole("link", { name: "学习回顾", exact: true }).click();
    const entry = page.getByTestId("review-entry");
    await expect(entry).toContainText("之前有 1 个点，再确认一下");
    await entry.click();
    await expect(page).toHaveURL(/\/review$/);
    await expect(
      page.getByRole("link", { name: "学习回顾", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("link", { name: "返回学习回顾", exact: true }),
    ).toHaveAttribute("href", "/progress");
    await expect(page.getByText(`来自 ${past.week_label}`)).toBeVisible();
    const option = (text: string) =>
      page
        .locator(".option")
        .filter({ has: page.getByText(text, { exact: true }) });
    await option(wrongAnswer(target) as string).click();
    // 第一次答错只给提示，不给答案。
    await expect(page.getByText("再试一次", { exact: true })).toBeVisible();
    await expect(page.getByText(target.scaffold_hint)).toBeVisible();
    await expect(page.getByText(target.explanation)).toHaveCount(0);
    await option(target.answer as string).click();
    await expect(page.getByText("这次拿稳了。", { exact: true })).toBeVisible();
    // 答对后自动前进，没有"下一题"按钮。
    await expect(
      page.getByRole("heading", { name: "这次回访，完成。" }),
    ).toBeVisible();
    await expect(page.getByText("这几个点都确认过了。")).toBeVisible();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(noOverflow)).toBe(true);
    }
    await page.screenshot({
      path: "artifacts/review-done-mobile.png",
      fullPage: true,
    });

    const after = (await (
      await student.get("/api/review")
    ).json()) as ReviewResponse;
    expect(after.items[0]).toMatchObject({ status: "done", attempt_no: 2 });
    expect(after.items[0].explanation).toBe(target.explanation);
    expect(
      (
        await student.post("/api/review/answer", {
          data: { key: after.items[0].key, answer: target.answer },
        })
      ).status(),
    ).toBe(409);
    // 回访不写入本周自检，也就不会进入首答正确率与完成率。
    const week = (await (
      await student.get("/api/week")
    ).json()) as WeekResponse;
    expect(week.week.week_id).toBe(later.week_id);
    expect(week.progress).toEqual(beforeReviewWeek.progress);
    const summary = (await (
      await teacher.get("/api/teacher/review?cohort=real")
    ).json()) as ReviewSummary;
    expect(summary.students).toContainEqual({
      student: "601号·回访松鼠",
      items: 1,
      done: 1,
      tags: [target.tag],
    });
    expect((await student.get("/api/teacher/review")).status()).toBe(200);
    expect(errors).toEqual([]);
  } finally {
    await teacher.dispose();
    await student.dispose();
  }
});

test("Agent term updates appear in the read-only outline and student roadmap; AI stays off", async ({
  page,
  playwright,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders(ownSource);
  await page.goto("/teacher");
  await page.getByLabel("教师密码").fill(password);
  await page.getByRole("button", { name: "进入教师工作台" }).click();
  await page.getByRole("link", { name: "学期与专栏进展" }).click();
  const term = (await (await page.request.get("/api/teacher/term")).json())
    .term as TermPlan;
  expect(term.term_id).toBe("demo-G7-A");
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("table").first().locator("tbody tr")).toHaveCount(
    term.weeks.length,
  );
  const invalid = await page.request.post("/api/teacher/term", {
    data: {
      confirmed: true,
      preview: true,
      content: {
        ...term,
        weeks: [
          term.weeks[0],
          { ...term.weeks[1], study_week: term.weeks[0].study_week },
        ],
      },
    },
  });
  expect(invalid.status()).toBe(400);
  expect((await invalid.json()).error).toContain("学习周序号不能重复");

  const focus = `端到端验证主线 ${Date.now()}`;
  const updated = {
    ...term,
    weeks: term.weeks.map((week) =>
      week.study_week === 6 ? { ...week, focus } : week,
    ),
  };
  expect(
    (
      await page.request.post("/api/teacher/term", {
        data: { content: updated, confirmed: true, preview: true },
      })
    ).status(),
  ).toBe(200);
  expect(
    (
      await page.request.post("/api/teacher/term", {
        data: { content: updated, confirmed: true },
      })
    ).status(),
  ).toBe(201);
  await page.reload();
  await expect(page.getByRole("heading", { name: "学期大纲" })).toBeVisible();
  await expect(page.getByRole("table").first().locator("tbody tr")).toHaveCount(
    term.weeks.length,
  );
  await page.screenshot({
    path: "artifacts/teacher-term-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.evaluate(noOverflow)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });

  await expect(page.getByText("用 AI 起草（可选）")).toHaveCount(0);
  expect(await (await page.request.get("/api/teacher/ai")).json()).toEqual({
    mode: "off",
    daily_limit: 20,
  });
  expect(
    (
      await page.request.post("/api/teacher/ai/draft", {
        data: { kind: "week", material: "x".repeat(40), consent: true },
      })
    ).status(),
  ).toBe(503);

  const student = await playwright.request.newContext({ baseURL: base });
  try {
    expect(
      (
        await student.post("/api/auth/login", {
          data: { role: "student", id: "01", pin: "2468" },
        })
      ).status(),
    ).toBe(200);
    const roadmap = (await (
      await student.get("/api/calendar")
    ).json()) as Roadmap;
    expect(roadmap.weeks.find((w) => w.study_week === 6)?.focus).toBe(focus);
    expect((await student.get("/api/teacher/term")).status()).toBe(200);
    expect(
      (
        await student.post("/api/teacher/term", {
          data: { content: term, confirmed: true },
        })
      ).status(),
    ).toBe(403);
  } finally {
    await student.dispose();
  }
  expect(errors).toEqual([]);
});
