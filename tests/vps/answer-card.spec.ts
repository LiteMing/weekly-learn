import { expect, test } from "@playwright/test";
import bank from "../../content/whiteboard-ladder.json" with { type: "json" };
test.use({
  viewport: { width: 1280, height: 720 },
  isMobile: false,
  hasTouch: true,
});
test("wrong answers stay in their lane on a short whiteboard", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "体验演示" }).click();
  await page.getByRole("link", { name: "多人刷题" }).click();
  const lane = (n: number) =>
    page.frameLocator(`iframe[title="${n}号学习页面"]`);
  for (const count of [2, 3]) {
    if (count === 3)
      await page.getByRole("button", { name: "3 人", exact: true }).click();
    const f = lane(count);
    const prompt = await f
      .locator(".ladder-question .question-prompt")
      .innerText();
    const q = bank.questions.find((item) => item.prompt === prompt)!;
    expect(
      await f.locator("html").evaluate((el) => el.scrollHeight - innerHeight),
    ).toBeLessThanOrEqual(1);
    const wrong = q.options!.find((option) => option !== q.answer)!;
    await f
      .locator(".option")
      .filter({ has: f.getByText(wrong, { exact: true }) })
      .tap();
    const card = f.getByRole("dialog", { name: "看看这一处。" });
    const next = card.getByRole("button", { name: "继续" });
    await expect(next).toBeInViewport({ ratio: 1 });
    const other = lane(1);
    const old = await other.locator(".question-prompt").innerText();
    const answer = bank.questions.find((item) => item.prompt === old)!
      .answer as string;
    await other
      .locator(".option")
      .filter({ has: other.getByText(answer, { exact: true }) })
      .tap();
    await expect(other.locator(".question-prompt")).not.toHaveText(old);
    await expect(card).toBeVisible();
    await other.getByRole("button", { name: "看榜单" }).tap();
    await expect(
      other.getByRole("dialog", { name: "榜单与积分" }),
    ).toBeVisible();
    await other.getByLabel("关闭榜单与积分").tap();
    await next.tap();
    await expect(card).toHaveCount(0);
  }
  await page.goto("/ladder");
  await page.getByRole("button", { name: "开始挑战" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".option").last()).toBeInViewport({ ratio: 1 });
});
