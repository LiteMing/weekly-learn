import { expect, type Page } from "@playwright/test";
import rawWeek from "../../content/demo-week.json" with { type: "json" };
import nextWeek from "../../content/demo-next-week.json" with { type: "json" };
import columns from "../../content/learning-columns.json" with { type: "json" };

export function weeklyQuestion(publicQuestion: { id: string; prompt: string }) {
  const question = [...rawWeek.stage1_base, ...nextWeek.stage1_base].find(
    (q) => q.id === publicQuestion.id && q.prompt === publicQuestion.prompt,
  );
  if (!question) throw Error("Missing grounded test question");
  return question;
}

export function weeklyChoice(publicQuestion: { id: string; prompt: string }) {
  const question = weeklyQuestion(publicQuestion);
  if (question.type !== "choice") throw Error("Expected a grounded choice");
  return {
    ...question,
    options: question.options as string[],
    answer: question.answer as string,
  };
}

async function scoped(page: Page, slot: number, path: string) {
  const room = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem("wl-whiteboard")!).room,
  );
  const response = await page.request.get("/api" + path, {
    headers: { "x-whiteboard-panel": `${room}:${slot}` },
  });
  expect(response.status()).toBe(200);
  return response.json();
}

export async function whiteboardFlow(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("button", { name: "体验演示", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "多人刷题", exact: true }),
  ).toBeVisible();
  const before = await (await page.request.get("/api/week")).json();
  const originalCookie = (await page.context().cookies()).find(
    (c) => c.name === "wl_session",
  )!.value;
  await page.getByRole("link", { name: "多人刷题", exact: true }).click();
  await expect(page).toHaveURL(/\/whiteboard$/);
  await expect(page.locator("iframe")).toHaveCount(2);
  const first = page.frameLocator('iframe[title="1号学习页面"]');
  const second = page.frameLocator('iframe[title="2号学习页面"]');
  const third = page.frameLocator('iframe[title="3号学习页面"]');
  for (const frame of [first, second]) {
    await expect(
      frame.getByRole("region", { name: "天梯练习题" }),
    ).toBeVisible();
    await expect(frame.locator(".site-header,.student-navigation")).toHaveCount(
      0,
    );
    await expect(frame.locator(".arena-season")).toHaveText("同屏挑战");
  }
  const firstPrompt = await first
    .locator(".ladder-question .question-prompt")
    .innerText();
  await page.getByRole("button", { name: "3 人", exact: true }).click();
  await expect(page.locator("iframe")).toHaveCount(3);
  await expect(third.getByRole("region", { name: "天梯练习题" })).toBeVisible();
  await expect(first.locator(".ladder-question .question-prompt")).toHaveText(
    firstPrompt,
  );
  for (const width of [1366, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1080 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(page.locator(".whiteboard-lane")).toHaveCount(3);
    await page.screenshot({
      path: `artifacts/whiteboard-three-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.getByLabel("1号学习内容").selectOption("/learn/1");
  await page.getByLabel("2号学习内容").selectOption("/learn/1");
  const q = weeklyChoice(before.week.stage1_base[0]);
  const nextPrompt = before.week.stage1_base[1].prompt.split("\n")[0];
  await expect(first.getByRole("heading", { level: 1 })).toContainText(
    q.prompt.split("\n")[0],
  );
  await expect(second.getByRole("heading", { level: 1 })).toContainText(
    q.prompt.split("\n")[0],
  );
  if (q.type !== "choice") throw Error("expected choice fixture");
  const correct =
    String.fromCharCode(
      65 + (q.options as string[]).indexOf(q.answer as string),
    ) +
    " " +
    q.answer;
  const choice = first.getByRole("button", { name: correct, exact: true });
  expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(64);
  await choice.click();
  await expect(first.getByRole("heading", { level: 1 })).toContainText(
    nextPrompt,
  );
  await expect(second.getByRole("heading", { level: 1 })).toContainText(
    q.prompt.split("\n")[0],
  );
  expect((await scoped(page, 1, "/week")).progress).toHaveLength(1);
  expect((await scoped(page, 2, "/week")).progress).toHaveLength(0);
  // The third pane starts a column immediately, while the others keep their questions.
  await page.getByLabel("3号学习内容").selectOption("/columns/english-start");
  await expect(third.getByRole("heading", { level: 1 })).toHaveText(
    columns[0].lessons[0].steps[0].title,
  );
  await third.getByRole("button", { name: "继续", exact: true }).click();
  await expect(third.getByRole("heading", { level: 1 })).toHaveText(
    columns[0].lessons[0].steps[1].title,
  );
  await page
    .getByLabel("2号学习内容")
    .selectOption("/columns/english-pronunciation");
  await expect(second.getByRole("heading", { level: 1 })).toHaveText(
    columns[1].lessons[0].steps[0].title,
  );
  await page.screenshot({
    path: "artifacts/whiteboard-mixed-1920.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "1 人", exact: true }).click();
  await expect(page.locator("iframe")).toHaveCount(1);
  await expect(first.getByRole("heading", { level: 1 })).toContainText(
    nextPrompt,
  );
  await page.getByRole("button", { name: "3 人", exact: true }).click();
  await expect(third.getByRole("heading", { level: 1 })).toHaveText(
    columns[0].lessons[0].steps[1].title,
  );
  await page.reload();
  await expect(page.locator("iframe")).toHaveCount(3);
  await expect(first.getByRole("heading", { level: 1 })).toContainText(
    nextPrompt,
  );
  await expect(second.getByRole("heading", { level: 1 })).toHaveText(
    columns[1].lessons[0].steps[0].title,
  );
  await expect(third.getByRole("heading", { level: 1 })).toHaveText(
    columns[0].lessons[0].steps[1].title,
  );
  await page
    .getByRole("button", { name: "重新开始1号面板", exact: true })
    .click();
  await expect(first.getByRole("heading", { level: 1 })).toContainText(
    q.prompt.split("\n")[0],
  );
  await expect(third.getByRole("heading", { level: 1 })).toHaveText(
    columns[0].lessons[0].steps[1].title,
  );
  await page.getByRole("button", { name: "全屏", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "退出全屏", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "退出全屏", exact: true }).click();
  expect(await (await page.request.get("/api/week")).json()).toEqual(before);
  expect(
    (await page.context().cookies()).find((c) => c.name === "wl_session")!
      .value,
  ).toBe(originalCookie);
  await page.getByRole("link", { name: "返回演示", exact: true }).click();
  await expect(page).not.toHaveURL(/\/whiteboard$/);
  expect(await (await page.request.get("/api/auth/me")).json()).toMatchObject({
    role: "student",
    id: "900000",
  });
  expect(errors).toEqual([]);
}
