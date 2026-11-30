import { expect, test, type Page, type Locator } from "@playwright/test";
import {
  sentenceTokens,
  type ParkIntent,
  type ParkState,
  placementOptions,
  previewParkIntent,
} from "../../shared/park";
const path = "/columns/sentence-park/lessons/build-your-park";
const first: ParkIntent = {
  action: "build",
  facility: "wheel",
  target: { x: 3, y: 4 },
  relation: "across_from",
  anchor: "fountain",
};
async function words(root: Page | Locator, tokens: string[]) {
  for (const token of tokens)
    await root
      .locator(".token-bank")
      .getByRole("button", { name: token, exact: true })
      .first()
      .click();
}
async function state(page: Page) {
  return (await (await page.request.get("/api" + path)).json()).park_states
    .park as ParkState;
}
async function choose(page: Page, intent: ParkIntent) {
  const names = {
    wheel: "摩天轮",
    coaster: "过山车",
    carousel: "旋转木马",
    cafe: "小吃店",
    garden: "花园",
    trees: "双生树",
    toilets: "洗手间",
  };
  await page
    .getByRole("button", { name: `选择${names[intent.facility]}`, exact: true })
    .click();
  await page
    .getByRole("button", {
      name: `选择位置 ${intent.target.x},${intent.target.y}`,
      exact: true,
    })
    .click();
  const select = page.getByRole("combobox", { name: "选择位置描述" });
  if (await select.count()) await select.selectOption(JSON.stringify(intent));
}
async function fits(page: Page) {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
}
test("design, language-only build/move, wrong-answer support, live ranking, persistence and lost-response retry", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  expect(
    (
      await page.request.post("/api/auth/login", {
        data: { role: "student", id: "900002", pin: "900000" },
      })
    ).status(),
  ).toBe(200);
  await page.goto("/columns");
  await expect(
    page.getByRole("heading", { name: "校园机器人", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("link")
    .filter({
      has: page.getByRole("heading", { name: "我的游乐场", exact: true }),
    })
    .click();
  await expect(page.locator(".park-map")).toBeVisible();
  await fits(page);
  await page.setViewportSize({ width: 1280, height: 950 });
  await page.screenshot({
    path: "artifacts/u3-preview/park-start-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await choose(page, first);
  expect((await state(page)).placements).toHaveLength(0);
  await expect
    .poll(async () =>
      page
        .locator(".park-command")
        .evaluate((el) => el.getBoundingClientRect().top),
    )
    .toBeLessThan(120);
  await page.screenshot({
    path: "artifacts/u3-preview/park-command-viewport.png",
  });
  await page.screenshot({
    path: "artifacts/u3-preview/park-command-mobile.png",
    fullPage: true,
  });
  await words(page, [...sentenceTokens(first)].reverse());
  await expect(
    page.getByRole("heading", { name: "刚才卡在哪里了？" }),
  ).toBeVisible();
  await expect(page.locator(".order-question")).toHaveCount(0);
  expect((await state(page)).placements).toHaveLength(0);
  await page.reload();
  await page.getByRole("button", { name: "单词不懂", exact: false }).click();
  for (const text of ["ferris wheel", "across from", "fountain"]) {
    await expect(page.locator(".park-word-card")).toContainText(text);
    await page.locator(".park-word-card").click();
    await expect(page.locator(".park-word-card small")).toHaveText(
      "记住了，点一下",
    );
    await page.locator(".park-word-card").click();
  }
  await expect(page.locator(".park-puzzle")).toBeVisible();
  let dropped = false;
  await page.route("**/park-command", async (route) => {
    if (!dropped) {
      dropped = true;
      await route.fetch();
      await route.abort("failed");
    } else await route.continue();
  });
  await words(page, sentenceTokens(first));
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "重试这次操作", exact: true }).click();
  await expect(page.locator('[data-testid="park-score"]')).toHaveText("40");
  await page.unroute("**/park-command");
  expect((await state(page)).correct_commands).toBe(1);
  await expect(page.locator(".park-ranking")).toContainText("第 1 名");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "摩天轮，点击调整位置", exact: true }),
  ).toBeVisible();
  const move = placementOptions((await state(page)).placements, "wheel").find(
    (o) => o.target.x === 3 && o.target.y === 5,
  )!;
  await choose(page, move);
  await words(page, sentenceTokens(move));
  await expect(page.locator('[data-testid="park-score"]')).toHaveText("48");
  for (const facility of ["carousel", "trees"] as const) {
    const intent = placementOptions(
      (await state(page)).placements,
      facility,
    )[0];
    await choose(page, intent);
    await words(page, sentenceTokens(intent));
    await expect(page.locator(".park-puzzle")).toHaveCount(0);
  }
  await expect(page.locator(".park-goal")).toContainText("开园目标达成");
  await fits(page);
  await page.setViewportSize({ width: 1280, height: 950 });
  await page.screenshot({
    path: "artifacts/u3-preview/park-built-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "artifacts/u3-preview/park-built-mobile.png",
    fullPage: true,
  });
  // Removal also needs a sentence; merely choosing the action never refunds
  // coins or mutates the park. The opening achievement stays complete.
  const beforeRemove = await state(page);
  await page.getByRole("button", { name: "选择双生树", exact: true }).click();
  await page
    .getByRole("button", { name: "用英语拆除这处设施", exact: true })
    .click();
  expect((await state(page)).placements).toHaveLength(
    beforeRemove.placements.length,
  );
  await words(page, ["Remove", "the", "trees", "."]);
  await expect(page.locator(".park-puzzle")).toHaveCount(0);
  expect((await state(page)).remaining).toBe(beforeRemove.remaining + 1);
  await expect(page.locator(".park-goal")).toContainText("开园目标达成");
  // A separate authenticated browser sees the real same-cohort board, not
  // made-up example rankings. Demo stays separate from ordinary students.
  const context = await browser.newContext();
  await context.request.post("http://127.0.0.1:5177/api/auth/demo");
  const demo = await context.request.get(
    "http://127.0.0.1:5177/api" + path + "/park-ranking?version=1&step_id=park",
  );
  expect((await demo.json()).entries).toHaveLength(0);
  await context.close();
});

test("two whiteboard designers build independently, compare layouts in the room, and reset one park only", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.request.post("/api/auth/demo");
  await page.goto("/whiteboard");
  await expect(page.locator("iframe")).toHaveCount(2);
  for (const slot of [1, 2])
    await page
      .getByLabel(`${slot}号学习内容`)
      .selectOption("/columns/sentence-park");
  const a = page.frameLocator('iframe[title="1号学习页面"]'),
    b = page.frameLocator('iframe[title="2号学习页面"]');
  for (const frame of [a, b]) {
    await expect(frame.locator(".park-map")).toBeVisible();
    await frame
      .getByRole("button", { name: "选择摩天轮", exact: true })
      .click();
    await frame
      .getByRole("button", { name: "选择位置 3,4", exact: true })
      .click();
    await words(frame.locator(".park-page"), sentenceTokens(first));
    await expect(frame.locator('[data-testid="park-score"]')).toHaveText("40");
  }
  await expect(b.locator(".park-ranking li")).toHaveCount(2);
  await page.screenshot({
    path: "artifacts/u3-preview/park-whiteboard.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "重新开始1号面板", exact: true })
    .click();
  await expect(a.locator('[data-testid="park-score"]')).toHaveText("0");
  await expect(b.locator('[data-testid="park-score"]')).toHaveText("40");
  expect((await state(page)).placements).toHaveLength(0);
});

test("facility influence preview changes neighbours and matches actual score after the English move", async ({
  page,
}) => {
  await page.request.post("/api/auth/login", {
    data: { role: "student", id: "900001", pin: "900000" },
  });
  await page.goto(path);
  await expect(page.locator(".park-map")).toBeVisible();
  await choose(page, first);
  await words(page, sentenceTokens(first));
  await expect(page.getByTestId("park-score")).toHaveText("40");
  const cafe: ParkIntent = {
    action: "build",
    facility: "cafe",
    target: { x: 2, y: 4 },
    relation: "left_of",
    anchor: "wheel",
  };
  await choose(page, cafe);
  await expect(page.locator(".park-forecast summary")).toContainText(
    "执行后 66 分",
  );
  await expect(page.locator(".park-forecast summary")).toContainText(
    "周围设施 +8 分",
  );
  await expect(page.getByTestId("park-score")).toHaveText("40");
  await expect(
    page.getByLabel("摩天轮预计受小吃店影响 +8分", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".park-influence-layer .positive")).toHaveCount(1);
  await words(page, sentenceTokens(cafe));
  await expect(page.getByTestId("park-score")).toHaveText("66");
  await expect(
    page.getByRole("button", { name: "摩天轮，点击调整位置", exact: true }),
  ).toContainText("48分");
  const move: ParkIntent = {
    action: "move",
    facility: "cafe",
    target: { x: 4, y: 2 },
    relation: "right_of",
    anchor: "fountain",
  };
  await choose(page, move);
  await expect(page.locator(".park-forecast summary")).toContainText(
    "执行后 58 分",
  );
  await expect(page.locator(".park-forecast summary")).toContainText(
    "周围设施 -8 分",
  );
  await page.locator(".park-forecast summary").click();
  await expect(page.locator(".park-forecast")).toContainText(
    "本设施 0 · 周围设施 -8",
  );
  expect((await state(page)).score.total).toBe(66);
  await fits(page);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.screenshot({
    path: "artifacts/u3-preview/park-influence-preview-desktop.png",
    fullPage: true,
  });
  await words(page, sentenceTokens(move));
  await expect(page.getByTestId("park-score")).toHaveText("58");
  await page.reload();
  await expect(page.getByTestId("park-score")).toHaveText("58");
  const near = previewParkIntent(
    (await state(page)).placements,
    { ...move, target: { x: 2, y: 4 }, relation: "left_of", anchor: "wheel" },
    18,
  );
  expect(near.delta).toBe(8);
});

test("corner placements practise in and at, keep every map place bilingual, and relocate with Put", async ({
  page,
}) => {
  await page.request.post("/api/auth/demo");
  await page.goto(path);
  await expect(page.locator(".park-map")).toBeVisible();
  for (const [zh, en] of [
    ["旋转木马", "carousel"],
    ["摩天轮", "ferris wheel"],
    ["过山车", "roller coaster"],
    ["小吃店", "cafe"],
    ["花园", "garden"],
    ["双生树", "trees"],
    ["洗手间", "toilets"],
  ]) {
    await expect(
      page.getByRole("button", { name: `选择${zh}`, exact: true }),
    ).toContainText(en);
  }
  await expect(
    page.getByRole("button", { name: "入口", exact: true }),
  ).toContainText("entrance");
  await expect(
    page.getByRole("button", { name: "喷泉", exact: true }),
  ).toContainText("fountain");
  await expect(page.locator(".park-place-key")).toContainText(
    "公园大道（Park Avenue）",
  );
  await expect(page.locator(".park-place-key")).toContainText(
    "花园路（Garden Road）",
  );
  const inside: ParkIntent = {
    action: "build",
    facility: "garden",
    target: { x: 1, y: 1 },
    relation: "in_the_corner",
    anchor: "park",
  };
  const street: ParkIntent = {
    action: "build",
    facility: "cafe",
    target: { x: 5, y: 2 },
    relation: "at_the_corner",
    anchor: "junction",
  };
  await choose(page, inside);
  await expect(page.locator(".park-corner-tip")).toContainText("in the corner");
  await expect(page.locator(".park-puzzle h2")).toContainText("游乐场（park）");
  await words(page, sentenceTokens(inside));
  await expect(page.locator(".park-puzzle")).toHaveCount(0);
  await choose(page, street);
  await expect(page.locator(".park-corner-tip")).toContainText("at the corner");
  await expect(page.locator(".park-puzzle h2")).toContainText(
    "公园大道（Park Avenue）",
  );
  await expect(page.locator(".park-puzzle h2")).toContainText(
    "花园路（Garden Road）",
  );
  await fits(page);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.screenshot({
    path: "artifacts/u3-preview/park-corner-bilingual-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".park-command").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: "artifacts/u3-preview/park-corner-bilingual-mobile.png",
    fullPage: true,
  });
  await words(page, sentenceTokens(street));
  await expect(page.locator(".park-puzzle")).toHaveCount(0);
  const move: ParkIntent = {
    ...street,
    action: "move",
    target: { x: 5, y: 5 },
    relation: "in_the_corner",
    anchor: "park",
  };
  await choose(page, move);
  await words(page, sentenceTokens(move));
  await expect(page.locator(".park-puzzle")).toHaveCount(0);
  await page.reload();
  expect((await state(page)).placements).toContainEqual({
    facility: "cafe",
    x: 5,
    y: 5,
  });
});
