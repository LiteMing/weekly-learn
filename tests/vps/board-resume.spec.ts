import { expect, test } from "@playwright/test";
test("resume after closing the board and retry a failed open", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "体验演示" }).click();
  await expect(page.getByRole("button", { name: "体验演示" })).toHaveCount(0);
  await page.goto("/whiteboard");
  const question = (p: typeof page) =>
    p.frameLocator("iframe").first().locator(".question-prompt");
  await expect(question(page)).toBeVisible();
  const text = await question(page).innerText();
  await page.close();
  const fresh = await context.newPage();
  await fresh.route(
    "**/api/auth/whiteboard",
    (r) => r.fulfill({ status: 503, json: { error: "连接失败" } }),
    { times: 1 },
  );
  await fresh.goto("/whiteboard");
  await expect(fresh.getByText("正在准备…")).toHaveCount(0);
  await fresh.getByRole("button", { name: "重新连接" }).click();
  await expect(question(fresh)).toHaveText(text);
});
