import { expect, test } from "@playwright/test";
import { sealAnswer, sealSalt } from "../../shared/answer-seal";
import type { PublicQuestion } from "../../shared/content";
import demoWeek from "../../content/demo-week.json" with { type: "json" };

test("similar-practice grading stays immediate while its answer sync is offline", async ({
  page,
  context,
}) => {
  const source = demoWeek.stage1_base.find(
    (question) => question.type === "choice",
  )!;
  if (source.type !== "choice")
    throw new Error("Expected a choice source question");
  const correctAnswer = source.answer as string;
  const options = source.options as string[];
  const question = {
    ...source,
    id: "sq_12345678-1234-4123-8123-123456789012",
    prompt: "A new sentence checks the same school-location phrase.",
    source_note: "错点加练 · AI 生成",
  };
  const login = await page.request.post("/api/auth/demo");
  expect(login.status()).toBe(200);
  const currentUser = await page.request.get("/api/auth/me");
  const { id: studentId } = (await currentUser.json()) as { id: string };
  const weekId = demoWeek.week_id;
  const seal = sealAnswer(
    "similar:" + weekId,
    question.id,
    question.answer,
    { a: question.answer, e: question.explanation, h: question.scaffold_hint },
    sealSalt(studentId, weekId, question.id),
  );
  await page.route("**/api/similar-practice/next**", async (route) => {
    const exclude = new URL(route.request().url()).searchParams.get("exclude");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        week_id: weekId,
        status: {
          ai_enabled: true,
          available: 1,
          queued: 0,
          working: 0,
          failed: 0,
        },
        next: exclude
          ? null
          : {
              question: question as PublicQuestion,
              seal,
              attempt_no: 0,
            },
      }),
    });
  });
  await page.goto("/practice/similar");
  await expect(page.getByRole("heading", { name: "错点加练" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: question.prompt }),
  ).toBeVisible();
  await context.setOffline(true);

  const wrong = options.find((option) => option !== correctAnswer)!;
  await page.getByRole("button", { name: new RegExp(wrong) }).click();
  await expect(
    page.getByText(question.scaffold_hint, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: new RegExp(correctAnswer) }),
  ).toBeEnabled();

  await page.getByRole("button", { name: new RegExp(correctAnswer) }).click();
  await expect(page.getByText("这次找对了。", { exact: true })).toBeVisible();
  const pending = await page.evaluate((accountId) =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith(`wl-answers:v1:${accountId}:item:`))
      .map((key) => JSON.parse(localStorage.getItem(key) || "null")),
    studentId,
  );
  expect(pending).toHaveLength(2);
  expect(pending.map((entry) => entry.endpoint)).toEqual([
    "/similar-practice/answer?incremental=1",
    "/similar-practice/answer?incremental=1",
  ]);
  await expect(page.getByText("正在同步刚完成的练习。")).toBeVisible();
  await context.setOffline(false);
});
