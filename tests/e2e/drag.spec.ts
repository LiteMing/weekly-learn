import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import rawWeek from "../../content/demo-week.json" with { type: "json" };
import rawBank from "../../content/ladder-bank.json" with { type: "json" };
import { ladderBankSchema, type LadderTicket } from "../../shared/ladder";
import type { WeekResponse } from "../../shared/types";
import { finishMemory, finishWeek } from "../helpers/learning-path";

const bank = ladderBankSchema.parse(rawBank);
test.describe.configure({ mode: "serial" });

test.afterEach(async ({ page }, info) => {
  if (!info.title.includes("extension ordering")) return;
  const me = await page.request.get("/api/auth/me");
  if (!me.ok() || (await me.json()).id !== "501") return;
  // The drag fixture now earns points too; do not leave it on another test's board.
  expect(
    (await page.request.post("/api/ladder/leave", { data: {} })).status(),
  ).toBe(200);
});

type Point = { x: number; y: number };

async function login(request: APIRequestContext, id: string) {
  expect(
    (
      await request.post("/api/auth/login", {
        data: { role: "student", id, pin: "583729" },
      })
    ).status(),
  ).toBe(200);
  await finishMemory(request);
}
async function middle(target: Locator): Promise<Point> {
  const box = await target.boundingBox();
  if (!box) throw Error("Element is not visible");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/** Presses the mouse on `from` and travels to `to`, leaving the button held. */
async function carry(page: Page, from: Locator, to: Point) {
  const start = await middle(from);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
}
/** Answers the choice questions before the first cloze through the API and opens it. */
async function openFirstCloze(page: Page, id: string) {
  await login(page.request, id);
  const { week } = (await (
    await page.request.get("/api/week")
  ).json()) as WeekResponse;
  const index = week.stage1_base.findIndex((q) => q.type === "cloze");
  expect(index).toBeGreaterThanOrEqual(0);
  const key = (questionId: string) => {
    const q = rawWeek.stage1_base.find((q) => q.id === questionId);
    if (!q) throw Error("The active week is not the demo week");
    return q;
  };
  for (const q of week.stage1_base.slice(0, index))
    expect(
      (
        await page.request.post("/api/answer", {
          data: {
            week_id: week.week_id,
            question_id: q.id,
            answer: key(q.id).answer,
            duration_ms: 5000,
          },
        })
      ).status(),
    ).toBe(200);
  await page.goto("/");
  const cloze = key(week.stage1_base[index].id);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    cloze.prompt.split("\n")[0],
  );
  return {
    answer: cloze.answer as string[],
    options: cloze.options as string[][],
    next: week.stage1_base[index + 1],
  };
}
const gap = (page: Page, n: number, word?: string) =>
  page.getByRole("button", {
    name: `第 ${n} 空${word ? `：${word}` : "，待填写"}`,
    exact: true,
  });
const candidate = (page: Page, n: number, word: string) =>
  page
    .getByRole("group", { name: `第 ${n} 空选项` })
    .getByRole("button", { name: word, exact: true });
const ghost = (page: Page) => page.locator(".drag-ghost");

test("cloze gaps are filled purely by dragging candidates onto the active gap", async ({
  page,
  playwright,
}) => {
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
  });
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
          data: [
            { id: "501", alias: "拖拽海獭", pin: "583729" },
            { id: "502", alias: "触屏松鼠", pin: "583729" },
          ],
        })
      ).status(),
    ).toBe(201);
  } finally {
    await teacher.dispose();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { answer, options } = await openFirstCloze(page, "501");
  const wrong = options[0].find((word) => word !== answer[0])!;

  // Dropping away from the active gap cancels, and must not count as a click.
  await carry(page, candidate(page, 1, wrong), { x: 195, y: 40 });
  await expect(ghost(page)).toHaveText(wrong);
  await expect(candidate(page, 1, wrong)).toHaveClass(/dragging/);
  await expect(gap(page, 1)).not.toHaveClass(/drop-target/);
  await page.mouse.up();
  await expect(ghost(page)).toHaveCount(0);
  await expect(gap(page, 1)).toBeVisible();

  // Leaving and coming back to the token itself is still a drag, not a click.
  const home = await middle(candidate(page, 1, wrong));
  await carry(page, candidate(page, 1, wrong), { x: home.x, y: home.y + 90 });
  await page.mouse.move(home.x, home.y, { steps: 6 });
  await page.mouse.up();
  await expect(ghost(page)).toHaveCount(0);
  await expect(gap(page, 1)).toBeVisible();

  for (const [index, word] of answer.entries()) {
    const n = index + 1;
    await carry(page, candidate(page, n, word), await middle(gap(page, n)));
    await expect(ghost(page)).toHaveText(word);
    await expect(ghost(page)).toHaveCSS("pointer-events", "none");
    await expect(ghost(page)).toHaveCSS("position", "fixed");
    await expect(gap(page, n)).toHaveClass(/drop-target/);
    // Nothing is filled until the token is released.
    await expect(gap(page, n)).toBeVisible();
    if (index === 0)
      await page.screenshot({ path: "artifacts/drag-cloze-mobile.png" });
    await page.mouse.up();
    await expect(ghost(page)).toHaveCount(0);
    if (n < answer.length) await expect(gap(page, n, word)).toBeVisible();
  }
  await expect(page.getByRole("status")).toContainText("答对了");
  expect(
    await page.evaluate(() =>
      document.documentElement.classList.contains("is-token-dragging"),
    ),
  ).toBe(false);
  expect(errors).toEqual([]);
});

test("a press that moves less than the drag threshold still behaves as a click", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page.request, "501");
  await page.goto("/");
  const q = rawWeek.stage1_base.filter((q) => q.type === "cloze")[1];
  const answer = q.answer as string[];
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    q.prompt.split("\n")[0],
  );
  const start = await middle(candidate(page, 1, answer[0]));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 3, start.y + 2, { steps: 3 });
  await expect(ghost(page)).toHaveCount(0);
  await expect(gap(page, 1)).toBeVisible();
  await page.mouse.up();
  await expect(gap(page, 1, answer[0])).toBeVisible();
  await expect(page.getByRole("group", { name: "第 2 空选项" })).toBeVisible();

  // Clicking a filled gap re-opens it, and a drag can then replace its word.
  await gap(page, 1, answer[0]).click();
  const other = (q.options as string[][])[0].find((w) => w !== answer[0])!;
  await carry(
    page,
    candidate(page, 1, other),
    await middle(gap(page, 1, answer[0])),
  );
  await page.mouse.up();
  await expect(gap(page, 1, other)).toBeVisible();
  await gap(page, 1, other).click();
  await candidate(page, 1, answer[0]).click();
  await candidate(page, 2, answer[1]).click();
  await expect(page.getByRole("status")).toContainText("答对了");
});

test("an extension ordering question is built, reordered and submitted by dragging", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await login(page.request, "501");
  // Practice rotates through the pool, so an ordering question turns up
  // before any question repeats.
  await finishWeek(page.request);
  let ticket!: LadderTicket;
  for (let i = 0; ; i++) {
    const response = await page.request.post("/api/ladder/next", {
      data: { pool: "extension", mode: "practice" },
    });
    expect(response.status()).toBe(200);
    ticket = (await response.json()) as LadderTicket;
    if (ticket.question.type === "order") break;
    expect(i).toBeLessThan(bank.questions.length);
    await page.request.post("/api/ladder/abandon", {
      data: { ticket_id: ticket.id },
    });
  }
  const q = bank.questions.find((q) => q.id === ticket.question.id)!;
  if (q.type !== "order") throw Error("Expected an extension order question");
  const a = q.answer;
  await page.goto("/ladder");
  await expect(page.getByRole("region", { name: "天梯练习题" })).toBeVisible();
  const slot = page.locator(".answer-slot");
  const tokens = page.getByRole("group", { name: "可选词块" });
  const placed = slot.getByRole("button");
  const inBank = (word: string) =>
    tokens.getByRole("button", { name: word, exact: true });
  const inSlot = (n: number, word: string) =>
    page.getByRole("button", {
      name: `移除第 ${n} 个词块 ${word}`,
      exact: true,
    });
  // Empty space inside the slot: its bottom padding never holds a token.
  const slotSpace = async (): Promise<Point> => {
    const box = (await slot.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height - 8 };
  };
  const centre = () =>
    page.evaluate(() =>
      document
        .querySelector(".order-question")!
        .scrollIntoView({ block: "center", behavior: "instant" }),
    );
  await centre();

  // A press that barely moves is a click: it appends the token.
  const first = await middle(inBank(a[0]));
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(first.x + 2, first.y + 3, { steps: 3 });
  await expect(ghost(page)).toHaveCount(0);
  await expect(placed).toHaveCount(0);
  await page.mouse.up();
  await expect(placed).toHaveText([a[0]]);

  // Bank -> empty slot space appends.
  await carry(page, inBank(a[2]), await slotSpace());
  await expect(ghost(page)).toHaveText(a[2]);
  await expect(slot).toHaveClass(/drop-target/);
  await expect(placed).toHaveCount(1);
  await page.mouse.up();
  await expect(placed).toHaveText([a[0], a[2]]);
  await expect(inBank(a[2])).toHaveCount(0);

  // Bank -> placed token inserts before it.
  await carry(page, inBank(a[1]), await middle(inSlot(1, a[0])));
  await expect(inSlot(1, a[0])).toHaveClass(/drop-before/);
  await page.mouse.up();
  await expect(placed).toHaveText([a[1], a[0], a[2]]);

  // Placed -> placed reorders; the token takes the place of the one it lands on.
  await carry(page, inSlot(1, a[1]), await middle(inSlot(2, a[0])));
  await expect(ghost(page)).toHaveText(a[1]);
  await expect(inSlot(2, a[0])).toHaveClass(/drop-after/);
  await page.screenshot({ path: "artifacts/drag-order-mobile.png" });
  await page.mouse.up();
  await expect(placed).toHaveText([a[0], a[1], a[2]]);
  await expect(inSlot(2, a[1])).toBeVisible();

  // Placed -> bank removes, and the release is not treated as a click elsewhere.
  await carry(page, inSlot(3, a[2]), await middle(tokens));
  await expect(tokens).toHaveClass(/drop-target/);
  await page.mouse.up();
  await expect(placed).toHaveText([a[0], a[1]]);
  await expect(inBank(a[2])).toBeEnabled();

  // Dropping outside every target changes nothing.
  await carry(page, inSlot(2, a[1]), { x: 195, y: 20 });
  await page.mouse.up();
  await expect(placed).toHaveText([a[0], a[1]]);

  // Keyboard: arrows move the focused token, Delete / Backspace remove it.
  await inSlot(2, a[1]).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(placed).toHaveText([a[1], a[0]]);
  await expect(inSlot(1, a[1])).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(placed).toHaveText([a[1], a[0]]);
  await page.keyboard.press("ArrowRight");
  await expect(placed).toHaveText([a[0], a[1]]);
  await expect(inSlot(2, a[1])).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(placed).toHaveText([a[0]]);
  await expect(inSlot(1, a[0])).toBeFocused();
  await page.keyboard.press("Backspace");
  await expect(placed).toHaveCount(0);
  await expect(inBank(a[0])).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(placed).toHaveText([a[0]]);

  // The answer goes out the moment the last token is dropped in.
  for (const [index, word] of a.entries()) {
    if (!index) continue;
    await expect(page.getByRole("status")).toHaveCount(0);
    await centre();
    await carry(page, inBank(word), await slotSpace());
    await page.mouse.up();
  }
  await expect(page.getByRole("status")).toContainText("答对了");
  await expect(
    page.getByRole("button", { name: /确认答案|提交这道题|下一题/ }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe("touch", () => {
  test.use({ hasTouch: true });
  test("a touch drag fills a gap without scrolling, while the rest of the page still scrolls", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 520 });
    const { answer, next } = await openFirstCloze(page, "502");
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: Point) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: at ? [{ x: Math.round(at.x), y: Math.round(at.y) }] : [],
      });
    const swipe = async (from: Point, to: Point) => {
      await touch("touchStart", from);
      for (let step = 1; step <= 8; step++)
        await touch("touchMove", {
          x: from.x + ((to.x - from.x) * step) / 8,
          y: from.y + ((to.y - from.y) * step) / 8,
        });
    };
    const scrollY = () => page.evaluate(() => Math.round(window.scrollY));
    for (const [index, word] of answer.entries()) {
      const n = index + 1;
      await candidate(page, n, word).scrollIntoViewIfNeeded();
      const before = await scrollY();
      await expect(candidate(page, n, word)).toHaveCSS("touch-action", "none");
      await swipe(
        await middle(candidate(page, n, word)),
        await middle(gap(page, n)),
      );
      await expect(ghost(page)).toHaveText(word);
      await expect(gap(page, n)).toHaveClass(/drop-target/);
      // Measured while the finger is still down: the drop itself changes the
      // page height, which may legitimately clamp the scroll position.
      expect(await scrollY()).toBe(before);
      await touch("touchEnd");
      await expect(ghost(page)).toHaveCount(0);
      if (n < answer.length) await expect(gap(page, n, word)).toBeVisible();
    }
    await expect(page.getByRole("status")).toContainText("答对了");
    // A swipe that starts off a token is left to the browser and scrolls. Wait
    // for the automatic advance first: it resets the scroll position itself.
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      next.prompt.split("\n")[0],
    );
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    const title = await middle(page.getByRole("heading", { level: 1 }));
    await swipe(title, { x: title.x, y: title.y - 120 });
    await touch("touchEnd");
    await expect.poll(scrollY).toBeGreaterThan(0);
  });
});
