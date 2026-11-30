import { expect, test, type Locator } from "@playwright/test";
import {
  whiteboardFlow,
  weeklyChoice,
  weeklyQuestion,
} from "../helpers/whiteboard";
import columns from "../../content/learning-columns.json" with { type: "json" };
import type { WeekResponse } from "../../shared/types";

async function contact(target: Locator, id: number) {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  return { id, x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.use({
  viewport: { width: 1920, height: 1080 },
  extraHTTPHeaders: { "cf-connecting-ip": "e2e-whiteboard" },
});
test("one to three whiteboard panes keep separate answers, columns and resume positions", async ({
  page,
}) => {
  test.setTimeout(120000);
  await whiteboardFlow(page);
});

test("the multiplayer entry stays out of the phone header", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "体验演示", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "信息后台", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "多人刷题", exact: true }),
  ).toBeHidden();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test.describe("whiteboard touch", () => {
  test.use({ hasTouch: true });
  test("three simultaneous touches answer separate panes and advance different activities once", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "体验演示", exact: true }).click();
    await page.getByRole("link", { name: "多人刷题", exact: true }).click();
    await page.getByRole("button", { name: "3 人", exact: true }).click();
    await expect(page.locator("iframe")).toHaveCount(3);
    for (const slot of [1, 2, 3])
      await page.getByLabel(`${slot}号学习内容`).selectOption("/learn/1");
    const week = (await (await page.request.get("/api/week")).json()).week;
    const q = weeklyChoice(week.stage1_base[0]);
    const name =
      String.fromCharCode(
        65 + (q.options as string[]).indexOf(q.answer as string),
      ) +
      " " +
      q.answer;
    const points = [];
    for (const slot of [1, 2, 3]) {
      const answer = page
        .frameLocator(`iframe[title="${slot}号学习页面"]`)
        .getByRole("button", { name, exact: true });
      points.push(await contact(answer, slot));
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: points,
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    for (const slot of [1, 2, 3]) {
      const frame = page.frameLocator(`iframe[title="${slot}号学习页面"]`);
      await expect(frame.getByRole("heading", { level: 1 })).toContainText(
        week.stage1_base[1].prompt.split("\n")[0],
      );
    }
    await page.getByLabel("1号学习内容").selectOption("/memory");
    await page.getByLabel("2号学习内容").selectOption("/columns/english-start");
    await page
      .getByLabel("3号学习内容")
      .selectOption("/columns/english-pronunciation");
    const first = page.frameLocator('iframe[title="1号学习页面"]');
    const second = page.frameLocator('iframe[title="2号学习页面"]');
    const third = page.frameLocator('iframe[title="3号学习页面"]');
    const initialWord = await first.locator(".memory-word").innerText();
    const deck = await (await page.request.get("/api/memory")).json();
    const meaning = deck.cards.find(
      (c: { en: string }) => c.en === initialWord,
    ).zh;
    const activities = [
      first.getByRole("button", { name: meaning, exact: true }),
      second.getByRole("button", { name: "继续", exact: true }),
      third.getByRole("button", { name: "继续", exact: true }),
    ];
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: await Promise.all(
        activities.map((target, i) => contact(target, i + 1)),
      ),
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(first.locator(".memory-word")).not.toHaveText(initialWord);
    await expect(second.getByRole("heading", { level: 1 })).toHaveText(
      columns[0].lessons[0].steps[1].title,
    );
    await expect(third.getByRole("heading", { level: 1 })).toHaveText(
      columns[1].lessons[0].steps[1].title,
    );
    await cdp.detach();
    expect(
      (await (await page.request.get("/api/week")).json()).progress,
    ).toEqual([]);
  });

  test("secondary touch contacts can drag words independently and cancelled taps leave answers unchanged", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "体验演示", exact: true }).click();
    await page.getByRole("link", { name: "多人刷题", exact: true }).click();
    await expect(page.locator("iframe")).toHaveCount(2);
    const room = await page.evaluate(
      () => JSON.parse(sessionStorage.getItem("wl-whiteboard")!).room,
    );
    const { week } = (await (
      await page.request.get("/api/week")
    ).json()) as WeekResponse;
    const index = week.stage1_base.findIndex((q) => q.type === "cloze");
    expect(index).toBeGreaterThanOrEqual(0);
    const question = weeklyQuestion(week.stage1_base[index]);
    const word = (question.answer as string[])[0];
    for (const slot of [1, 2]) {
      for (const q of week.stage1_base.slice(0, index)) {
        const response = await page.request.post("/api/answer", {
          headers: { "x-whiteboard-panel": `${room}:${slot}` },
          data: {
            week_id: week.week_id,
            question_id: q.id,
            answer: weeklyQuestion(q).answer,
            duration_ms: 5000,
          },
        });
        expect(response.status()).toBe(200);
      }
      await page.getByLabel(`${slot}号学习内容`).selectOption("/learn/1");
    }
    const frames = [1, 2].map((slot) =>
      page.frameLocator(`iframe[title="${slot}号学习页面"]`),
    );
    const from = await Promise.all(
      frames.map((frame, i) =>
        contact(
          frame
            .getByRole("group", { name: "第 1 空选项" })
            .getByRole("button", { name: word, exact: true }),
          i + 1,
        ),
      ),
    );
    const to = await Promise.all(
      frames.map((frame, i) =>
        contact(
          frame.getByRole("button", { name: "第 1 空，待填写", exact: true }),
          i + 1,
        ),
      ),
    );
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: from,
    });
    for (let step = 1; step <= 8; step++)
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: from.map((p, i) => ({
          id: p.id,
          x: p.x + ((to[i].x - p.x) * step) / 8,
          y: p.y + ((to[i].y - p.y) * step) / 8,
        })),
      });
    for (const frame of frames)
      await expect(frame.locator(".drag-ghost")).toHaveText(word);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    for (const frame of frames) {
      await expect(frame.locator(".drag-ghost")).toHaveCount(0);
      await expect(
        frame.getByRole("button", { name: `第 1 空：${word}`, exact: true }),
      ).toBeVisible();
    }
    const nextWord = frames[1]
      .getByRole("group", { name: "第 2 空选项" })
      .getByRole("button")
      .first();
    const cancelled = await contact(nextWord, 1);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [cancelled],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchCancel",
      touchPoints: [],
    });
    await expect(
      frames[1].getByRole("button", { name: "第 2 空，待填写", exact: true }),
    ).toBeVisible();
    await expect(frames[1].locator(".drag-ghost")).toHaveCount(0);
    await cdp.detach();
  });
});
