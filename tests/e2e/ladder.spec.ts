import { expect, test, type APIRequestContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import rawBank from "../../content/ladder-bank.json" with { type: "json" };
import { finishMemory, finishWeek } from "../helpers/learning-path";
import {
  ladderBankSchema,
  type LadderOverview,
  type LadderTicket,
  type Pool,
} from "../../shared/ladder";
const bank = ladderBankSchema.parse(rawBank);
test.describe.configure({ mode: "serial" });
const quote = (value: unknown) => `'${String(value).replaceAll("'", "''")}'`;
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
function fixture(sql: string) {
  const state = JSON.parse(
    readFileSync(".wrangler/e2e-active.json", "utf8"),
  ) as { persist: string };
  if (!resolve(state.persist).startsWith(resolve(".wrangler") + "\\"))
    throw new Error("Unexpected test persistence path");
  writeFileSync(".wrangler/ladder-e2e-fixture.sql", sql);
  execFileSync(
    process.execPath,
    [
      "node_modules/wrangler/bin/wrangler.js",
      "d1",
      "execute",
      "weekly-learn",
      "--local",
      "--persist-to",
      state.persist,
      "--file=.wrangler/ladder-e2e-fixture.sql",
    ],
    { stdio: "pipe" },
  );
}
function seededScores(
  seasonId: string,
  now: number,
  entries: { id: string; cohort: string; scores: number[] }[],
) {
  return entries
    .flatMap((entry) => [
      `INSERT INTO ladder_entries(id,season_id,student_id,cohort,active,joined_at) VALUES(${quote(crypto.randomUUID())},${quote(seasonId)},${quote(entry.id)},${quote(entry.cohort)},1,${now});`,
      ...entry.scores.map((score, n) => {
        const q = bank.questions.find(
          (q) => q.pool === (score === 15 ? "extension" : "core"),
        )!;
        return `INSERT INTO ladder_tickets(id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at,submitted_at,answer,correct,score) VALUES(${quote(crypto.randomUUID())},${quote(entry.id)},${quote(seasonId)},${quote(`fixture-${entry.id}-${n}`)},${quote(q.pool)},'ranked',${quote(seasonId)},${quote(JSON.stringify(q))},${now},${now + 100000},${now + 2000},${quote(q.answer)},1,${score});`;
      }),
    ])
    .join("\n");
}

test("rank shortcut updates during tap-to-answer and correct answers advance automatically", async ({
  page,
  playwright,
}) => {
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
  });
  await teacher.post("/api/auth/login", {
    data: { role: "teacher", password: "replace-with-a-private-local-password" },
  });
  expect(
    (
      await teacher.post("/api/teacher/roster", {
        data: ["201", "202", "203"].map((id, i) => ({
          id,
          alias: ["练习海獭", "练习松鼠", "练习白鲸"][i],
          pin: "583729",
        })),
      })
    ).status(),
  ).toBe(201);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("学号", { exact: true }).fill("201");
  await page.getByLabel("学习口令", { exact: true }).fill("583729");
  await page.getByRole("button", { name: "进入本周学习" }).click();
  await expect(page.getByRole("region", { name: "本周单元" })).toBeVisible();
  await finishWeek(page.request);
  await page.reload();
  await page.getByRole("link", { name: "刷题天梯", exact: true }).click();
  await expect(page.getByTestId("rank-shortcut")).toContainText("暂未上榜");
  const example = await (
    await page.request.post("/api/ladder/preview", { data: { pool: "core" } })
  ).json();
  expect(example.answer).toBeTruthy();
  const before = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(before.joined).toBe(true);
  expect(before.me?.rating).toBe(0);
  expect(before.pools.find((p) => p.pool === "core")!.eligible).toBe(67);
  fixture(
    seededScores(before.season.id, Date.now() - 60000, [
      { id: "202", cohort: "real", scores: [15, 15] },
      { id: "203", cohort: "real", scores: [15, 15] },
    ]),
  );
  await page.getByRole("button", { name: "看榜单", exact: true }).click();
  const board = page.getByRole("dialog", { name: "榜单与积分", exact: true });
  await expect(board.getByRole("checkbox")).toHaveCount(0);
  await expect(board.getByRole("button", { name: "加入本周天梯" })).toHaveCount(
    0,
  );
  await expect(page.getByTestId("rank-shortcut")).toContainText("暂未上榜");
  await board.getByRole("button", { name: "关闭榜单与积分" }).click();
  await page.getByRole("button", { name: "开始挑战", exact: true }).click();
  let submitted: { ticket_id: string; answer: string } | null = null;
  for (let i = 0; i < 3; i++) {
    const snapshot = (await (
      await page.request.get("/api/ladder")
    ).json()) as LadderOverview;
    const ticket = snapshot.active_ticket!;
    expect(ticket.question).not.toHaveProperty("answer");
    expect(ticket.question.id).not.toBe(example.id);
    expect(
      (
        await page.request.post("/api/ladder/preview", {
          data: { pool: "core" },
        })
      ).status(),
    ).toBe(409);
    const answer = bank.questions.find(
      (q) => q.id === ticket.question.id,
    )!.answer;
    if (ticket.question.type !== "choice" || typeof answer !== "string")
      throw Error("Core pool must use choice");
    if (i === 2)
      await expect(page.getByTestId("rank-shortcut")).toContainText(
        "本题答对可升至第 1 名",
      );
    await page.reload();
    await expect(
      page.getByRole("region", { name: "天梯练习题" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /提交这道题|下一题/ }),
    ).toHaveCount(0);
    if (i === 1) {
      // 短题在高屏已能完整显示；用较矮视口产生真实滚动，继续验证吸顶位置。
      await page.setViewportSize({ width: 320, height: 520 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const shortcutHeight = (await page
        .getByTestId("rank-shortcut")
        .boundingBox())!.height;
      await page.evaluate((offset) => {
        const question = document.getElementById("ladder-question")!;
        window.scrollTo({
          top: question.getBoundingClientRect().top + window.scrollY - offset,
          behavior: "instant",
        });
      }, shortcutHeight + 16);
      const shortcut = await page.getByTestId("rank-shortcut").boundingBox();
      const question = await page
        .getByRole("region", { name: "天梯练习题" })
        .boundingBox();
      expect(shortcut!.y).toBeGreaterThanOrEqual(0);
      expect(shortcut!.y).toBeLessThan(15);
      expect(shortcut!.y + shortcut!.height).toBeLessThan(question!.y);
      await page.screenshot({
        path: "artifacts/ladder-rank-shortcut-viewport.png",
      });
      await page.screenshot({
        path: "artifacts/ladder-rank-shortcut-mobile.png",
        fullPage: true,
      });
    }
    const overviewUrl = (url: URL) => url.pathname === "/api/ladder";
    let extraBoardReads = 0;
    await page.route(overviewUrl, async (route) => {
      extraBoardReads++;
      await route.abort();
    });
    const optionIndex = ticket.question.options.indexOf(answer);
    await page
      .getByRole("group", { name: "天梯答案选项" })
      .getByRole("button", {
        name: String.fromCharCode(65 + optionIndex) + " " + answer,
        exact: true,
      })
      .click();
    await expect(page.getByRole("status")).toContainText(
      `+${[10, 12, 14][i]} 天梯分`,
    );
    const hint = page.getByTestId("rank-shortcut");
    if (i < 2) {
      await expect(hint).toContainText("当前第 3 名");
      await expect(hint).toContainText(
        "再得 " + [20, 8][i] + " 天梯分，可并列第 1 名",
      );
    } else {
      await expect(hint).toContainText("当前第 1 名");
      await expect(hint).toContainText("当前领先");
    }
    submitted = { ticket_id: ticket.id, answer };
    await expect
      .poll(async () => {
        const state = (await (
          await page.request.get("/api/ladder")
        ).json()) as LadderOverview;
        return Boolean(
          state.active_ticket && state.active_ticket.id !== ticket.id,
        );
      })
      .toBe(true);
    expect(extraBoardReads).toBe(0);
    await page.unroute(overviewUrl);
  }
  const replay = await (
    await page.request.post("/api/ladder/answer", { data: submitted })
  ).json();
  expect(replay.replayed).toBe(true);
  const overview = (await (
    await page.request.get("/api/ladder?cohort=demo")
  ).json()) as LadderOverview;
  expect(overview.cohort).toBe("real");
  expect(overview.me!.rating).toBe(36);
  expect(overview.points).toBe(0);
  for (const row of overview.leaderboard)
    expect(row).not.toHaveProperty("student_id");
  expect((await page.request.get("/api/teacher/ladder")).status()).toBe(403);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({
    path: "artifacts/ladder-desktop.png",
    fullPage: true,
  });
  await teacher.dispose();
});

test("weekly rewards settle exactly once with ties and separate cohorts, and banks stay frozen", async ({
  request,
  page,
}) => {
  await login(request, "201");
  const current = (await (
    await request.get("/api/ladder")
  ).json()) as LadderOverview;
  const start = current.season.starts_at - 14 * 86400000;
  const end = start + 7 * 86400000;
  const oldId = new Date(start + 8 * 3600000).toISOString().slice(0, 10);
  fixture(
    `INSERT INTO ladder_seasons(id,starts_at,ends_at,bank_content) VALUES(${quote(oldId)},${start},${end},${quote(JSON.stringify(bank))});\n` +
      seededScores(oldId, start + 60000, [
        { id: "201", cohort: "real", scores: [15, 15] },
        { id: "202", cohort: "real", scores: [15, 15] },
        { id: "203", cohort: "real", scores: [10] },
        { id: "01", cohort: "demo", scores: [15] },
      ]),
  );
  const results = await Promise.all([
    request.get("/api/ladder"),
    request.get("/api/ladder"),
  ]);
  for (const response of results) {
    const data = (await response.json()) as LadderOverview;
    expect(data.points).toBe(100);
    expect(data.rewards).toHaveLength(1);
    expect(data.rewards[0].rank).toBe(1);
  }
  await login(request, "203");
  const third = (await (
    await request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(third.points).toBe(60);
  expect(third.rewards[0].rank).toBe(3);
  await request.post("/api/auth/login", {
    data: { role: "student", id: "01", pin: "2468" },
  });
  const demo = (await (
    await request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(demo.points).toBe(100);
  expect(demo.rewards[0].rank).toBe(1);
  await request.post("/api/auth/login", {
    data: { role: "teacher", password: "replace-with-a-private-local-password" },
  });
  const bad = await request.post("/api/teacher/ladder/bank", {
    data: { content: { ...bank, questions: [] }, confirmed: true },
  });
  expect(bad.status()).toBe(400);
  const next = { ...bank, bank_id: "e2e-next-ladder-bank" };
  await page.request.post("/api/auth/login", {
    data: { role: "teacher", password: "replace-with-a-private-local-password" },
  });
  await page.goto("/teacher/ladder");
  await expect(
    page.getByRole("button", { name: "练习海獭", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "搜索学生" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /校验天梯题库|保存为下轮题库/ }),
  ).toHaveCount(0);
  const checked = await page.request.post("/api/teacher/ladder/bank", {
    data: { content: next, confirmed: true, preview: true },
  });
  expect(checked.status()).toBe(200);
  expect(await checked.json()).toMatchObject({ count: 106 });
  expect(
    (
      await page.request.post("/api/teacher/ladder/bank", {
        data: { content: next, confirmed: true },
      })
    ).status(),
  ).toBe(201);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({
    path: "artifacts/teacher-ladder-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/teacher-ladder-mobile.png",
    fullPage: true,
  });
  expect(
    (
      await request.post("/api/teacher/ladder/bank", {
        data: { content: next, confirmed: true },
      })
    ).status(),
  ).toBe(409);
  const saved = await (await request.get("/api/teacher/ladder")).json();
  expect(saved.current_bank.bank_id).toBe(bank.bank_id);
  expect(saved.next_bank.bank_id).toBe(next.bank_id);
});

test("concurrent requests share one ticket and unlimited scoring cycles through repeated questions", async ({
  request,
}) => {
  await login(request, "201");
  const before = (await (
    await request.get("/api/ladder")
  ).json()) as LadderOverview;
  if (before.active_ticket)
    await request.post("/api/ladder/abandon", {
      data: { ticket_id: before.active_ticket.id },
    });
  const responses = await Promise.all([
    request.post("/api/ladder/next", {
      data: { pool: "core", mode: "ranked" },
    }),
    request.post("/api/ladder/next", {
      data: { pool: "core", mode: "practice" },
    }),
  ]);
  const tickets = await Promise.all(
    responses.map((r) => r.json() as Promise<LadderTicket>),
  );
  expect(tickets[0].id).toBe(tickets[1].id);
  expect(tickets[0].mode).toBe("ranked");
  await request.post("/api/ladder/abandon", {
    data: { ticket_id: tickets[0].id },
  });
  const coreSize = bank.questions.filter((q) => q.pool === "core").length;
  const seen = new Set<string>();
  let repeated = 0;
  // Issue beyond both the former daily cap and the complete pool size. Closing
  // via abandon keeps this integration loop quick; actual repeat scoring is
  // tested below through the browser and against native SQLite in unit tests.
  for (let i = 0; i < coreSize + 3; i++) {
    const response = await request.post("/api/ladder/next", {
      data: { pool: "core", mode: "ranked" },
    });
    expect(response.status()).toBe(200);
    const ticket = (await response.json()) as LadderTicket;
    expect(ticket.mode).toBe("ranked");
    expect(ticket.potential_score).toBeGreaterThan(0);
    expect(ticket.base_score).toBe(ticket.repeat_question ? 5 : 10);
    if (ticket.repeat_question) repeated++;
    seen.add(ticket.question.id);
    await request.post("/api/ladder/abandon", {
      data: { ticket_id: ticket.id },
    });
  }
  expect(seen.size).toBe(coreSize);
  expect(repeated).toBeGreaterThan(0);
  const after = (await (
    await request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(after.daily_limit).toBeNull();
  expect(after.daily_used).toBeGreaterThan(20);
  expect(after.me!.rating).toBe(before.me!.rating);
});

test("previously seen questions still score after twenty attempts, reload and duplicate submission", async ({
  page,
}) => {
  await login(page.request, "201");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ladder");
  await expect(
    page.getByRole("button", { name: "开始挑战", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText(/今日剩|计分机会已用完/)).toHaveCount(0);
  const before = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(before.daily_used).toBeGreaterThan(20);
  expect(before.pools.find((p) => p.pool === "core")!.eligible).toBe(0);
  await page.getByRole("button", { name: "开始挑战", exact: true }).click();
  const ticket = (
    (await (await page.request.get("/api/ladder")).json()) as LadderOverview
  ).active_ticket!;
  expect(ticket).toMatchObject({
    mode: "ranked",
    repeat_question: true,
    base_score: 5,
    potential_score: 5,
  });
  await expect(page.getByRole("region", { name: "天梯练习题" })).toContainText(
    "复习计分",
  );
  await expect(page.getByRole("region", { name: "天梯练习题" })).toContainText(
    "答对 +5",
  );
  await page.reload();
  const q = bank.questions.find((q) => q.id === ticket.question.id)!;
  if (q.type !== "choice" || ticket.question.type !== "choice")
    throw Error("Expected core choice");
  const name =
    String.fromCharCode(65 + ticket.question.options.indexOf(q.answer)) +
    " " +
    q.answer;
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("status")).toContainText("+5 天梯分");
  await expect
    .poll(async () => {
      const state = (await (
        await page.request.get("/api/ladder")
      ).json()) as LadderOverview;
      return Boolean(
        state.active_ticket &&
        state.active_ticket.id !== ticket.id &&
        state.active_ticket.mode === "ranked",
      );
    })
    .toBe(true);
  const replay = await (
    await page.request.post("/api/ladder/answer", {
      data: { ticket_id: ticket.id, answer: q.answer },
    })
  ).json();
  expect(replay).toMatchObject({
    replayed: true,
    score: 5,
    repeat_question: true,
  });
  const after = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(after.me!.rating).toBe(before.me!.rating + 5);
  expect(after.active_ticket).toMatchObject({
    mode: "ranked",
    repeat_question: true,
    base_score: 5,
    potential_score: 6,
  });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `artifacts/unlimited-repeat-${width}.png`,
      fullPage: true,
    });
  }
  // Release this test's extra score so the following shared-board fixture keeps
  // its deliberate original ranking; production scores are never adjusted.
  await page.request.post("/api/ladder/leave", { data: {} });
});

test("extension ordering submits on the final token, scores once and automatically continues", async ({
  page,
}) => {
  await login(page.request, "202");
  await finishWeek(page.request);
  const current = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  fixture(
    bank.questions
      .filter((q) => q.pool === "extension" && q.type === "choice")
      .map(
        (q) =>
          "INSERT INTO ladder_previews(season_id,student_id,question_id,created_at) VALUES(" +
          [
            quote(current.season.id),
            quote("202"),
            quote(q.id),
            Date.now(),
          ].join(",") +
          ");",
      )
      .join("\n"),
  );
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/ladder");
  await page
    .getByRole("group", { name: "选择题池" })
    .getByRole("button", { name: "拓展挑战" })
    .click();
  await page.getByRole("button", { name: "开始挑战" }).click();
  const state = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  const ticket = state.active_ticket!;
  expect(ticket.question.type).toBe("order");
  expect(ticket.question).not.toHaveProperty("answer");
  const q = bank.questions.find((q) => q.id === ticket.question.id)!;
  if (q.type !== "order") throw Error("Expected an extension order question");
  const tokens = page.getByRole("group", { name: "可选词块" });
  await tokens.getByRole("button", { name: q.answer[0], exact: true }).click();
  await page
    .getByRole("button", {
      name: "移除第 1 个词块 " + q.answer[0],
      exact: true,
    })
    .click();
  for (const token of q.answer.slice(0, -1))
    await tokens.getByRole("button", { name: token, exact: true }).click();
  await expect(
    page.getByRole("button", { name: /确认答案|提交这道题|下一题/ }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/extension-order-mobile.png",
    fullPage: true,
  });
  await tokens
    .getByRole("button", { name: q.answer.at(-1)!, exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("+15 天梯分");
  await expect
    .poll(async () => {
      const state = (await (
        await page.request.get("/api/ladder")
      ).json()) as LadderOverview;
      return Boolean(
        state.active_ticket && state.active_ticket.id !== ticket.id,
      );
    })
    .toBe(true);
  const replay = await (
    await page.request.post("/api/ladder/answer", {
      data: { ticket_id: ticket.id, answer: q.answer },
    })
  ).json();
  expect(replay.replayed).toBe(true);
  const after = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(after.me!.rating).toBe(current.me!.rating + 15);
});

test("leaving the practice page cancels a pending automatic next question", async ({
  page,
}) => {
  await login(page.request, "203");
  await finishWeek(page.request);
  await page.goto("/ladder");
  await page.getByRole("button", { name: "开始挑战", exact: true }).click();
  const current = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  const ticket = current.active_ticket!;
  const q = bank.questions.find((q) => q.id === ticket.question.id)!;
  if (q.type !== "choice" || ticket.question.type !== "choice")
    throw Error("Expected choice");
  await page.clock.install();
  const i = ticket.question.options.indexOf(q.answer);
  await page
    .getByRole("group", { name: "天梯答案选项" })
    .getByRole("button", {
      name: String.fromCharCode(65 + i) + " " + q.answer,
      exact: true,
    })
    .click();
  await expect(page.getByRole("status")).toContainText("答对了");
  await page.getByTestId("learning-step-week").click();
  await expect(page.getByRole("region", { name: "本周单元" })).toBeVisible();
  await page.clock.runFor(1200);
  const after = (await (
    await page.request.get("/api/ladder")
  ).json()) as LadderOverview;
  expect(after.active_ticket).toBeNull();
});
