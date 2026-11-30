import { expect, test } from "@playwright/test";
import raw from "../../content/demo-week.json" with { type: "json" };
import { finishLadderQuestion } from "../helpers/learning-path";
test.describe.configure({ mode: "serial" });

test("student finishes all stages, receives a hint and gets rule feedback on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("学号", { exact: true }).fill("01");
  await page.getByLabel("学习口令", { exact: true }).fill("2468");
  await page.getByRole("button", { name: "进入本周学习" }).click();
  await expect(page.getByRole("region", { name: "本周单元" })).toContainText(
    raw.unit_title,
  );
  await page
    .getByRole("navigation", { name: "本周关卡" })
    .getByRole("link", { name: /词块与填空/ })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    raw.stage1_base[0].prompt.split("\n")[0],
  );
  await page.getByText("本周知识与目标", { exact: true }).click();
  await expect(page.getByText(raw.targets[0], { exact: true })).toBeVisible();
  await expect(page.getByText(/待教材核验|尚未核验|用于验证交互/)).toHaveCount(
    0,
  );
  await expect(page.getByText(raw.edition_note, { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByText(raw.source_reference, { exact: true }),
  ).toHaveCount(0);
  await page.getByText("本周知识与目标", { exact: true }).click();
  await expect(
    page
      .getByRole("navigation", { name: "本周关卡" })
      .getByRole("link", { name: /语法自检/ }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/student-mobile.png",
    fullPage: true,
  });
  const payload = await (await page.request.get("/api/week")).json();
  expect(payload.week.stage1_base[0]).not.toHaveProperty("answer");
  expect((await page.request.get("/api/teacher/report")).status()).toBe(200);
  expect(payload.preview_access).toBe(true);
  for (const [stageIndex, questions] of [
    raw.stage1_base,
    raw.stage2_grammar,
  ].entries()) {
    for (const [index, q] of questions.entries()) {
      await expect(page.getByRole("heading", { level: 1 })).toContainText(
        q.prompt.split("\n")[0],
      );
      await expect(
        page.getByRole("button", { name: /确认答案|提交这道题|下一题/ }),
      ).toHaveCount(0);
      if (q.type === "choice") {
        const answer = q.answer as string;
        const options = q.options as string[];
        if (stageIndex === 0 && index === 0) {
          await page.getByRole("button", { name: /^A next to/ }).click();
          await expect(page.getByRole("status")).toContainText(q.scaffold_hint);
          await expect(
            page.getByRole("button", { name: /B across from/ }),
          ).toBeEnabled({ timeout: 6000 });
          await expect(page.getByRole("heading", { level: 1 })).toContainText(
            q.prompt.split("\n")[0],
          );
        }
        await page
          .getByRole("button", {
            name:
              String.fromCharCode(65 + options.indexOf(answer)) + " " + answer,
            exact: true,
          })
          .click();
      } else {
        const answer = q.answer as string[];
        if (index === 2) {
          // Only a completed sentence is submitted; a wrong gap stays for correction.
          await page
            .getByRole("group", { name: "第 1 空选项" })
            .getByRole("button", { name: "Is", exact: true })
            .click();
          const partial = await (await page.request.get("/api/week")).json();
          expect(
            partial.progress.some(
              (p: { question_id: string }) => p.question_id === q.id,
            ),
          ).toBe(false);
          await page.screenshot({
            path: "artifacts/cloze-mobile.png",
            fullPage: true,
          });
          await page
            .getByRole("group", { name: "第 2 空选项" })
            .getByRole("button", { name: answer[1], exact: true })
            .click();
          await expect(page.getByRole("status")).toContainText(q.scaffold_hint);
          await page.reload();
          await expect(
            page.getByRole("button", { name: "第 2 空：any", exact: true }),
          ).toBeVisible();
          await expect(
            page
              .getByRole("group", { name: "第 1 空选项" })
              .getByRole("button", { name: answer[0], exact: true }),
          ).toBeEnabled({ timeout: 6000 });
          await page
            .getByRole("group", { name: "第 1 空选项" })
            .getByRole("button", { name: answer[0], exact: true })
            .click();
        } else {
          for (const [gap, word] of answer.entries())
            await page
              .getByRole("group", { name: "第 " + (gap + 1) + " 空选项" })
              .getByRole("button", { name: word, exact: true })
              .click();
        }
      }
      await expect(page.getByRole("status")).toContainText(/答对了|这次找对了/);
      // The next iteration waits for the new heading; no next/confirm button is used.
    }
  }
  await expect(
    page.getByRole("heading", { name: "本周基础练习完成。" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "选做微表达", exact: true }).click();
  await page
    .getByLabel("你的三句话")
    .fill(
      "There is a gym next to the library. There are two books on the desk. The art building is across from the gym.",
    );
  for (let i = 0; i < 5; i++) {
    await page
      .getByRole("button", { name: "检查我的句子", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "基础检查结果", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "检查我的句子", exact: true }),
    ).toBeEnabled();
  }
  await expect(page.getByText(/今天还可获取.*AI 建议/)).toHaveCount(0);
  const extra = await page.request.post("/api/ai-grade", {
    data: {
      week_id: raw.week_id,
      text: "There is a library. It is next to the gym. There are books.",
    },
  });
  expect(extra.status()).toBe(200);
  expect(await extra.json()).toMatchObject({ mode: "rules", remaining: null });
  await page.reload();
  await page
    .getByLabel("你的三句话")
    .fill("There is a library. It is next to the gym. There are books.");
  await page.getByRole("button", { name: "检查我的句子", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "基础检查结果", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "检查我的句子", exact: true }),
  ).toBeEnabled();
  await page.screenshot({
    path: "artifacts/writing-rules-unlimited-mobile.png",
    fullPage: true,
  });
  await finishLadderQuestion(page.request);
  await page.goto("/progress");
  await expect(page.getByText("订正后答对", { exact: true })).toHaveCount(2);
  await expect(page.locator(".record-item")).toHaveCount(10);
  const firstRecord = page.locator(".record-item").first();
  await expect(firstRecord.locator(".record-explanation")).not.toBeVisible();
  await firstRecord.locator("summary").click();
  await expect(firstRecord).toContainText(raw.stage1_base[0].explanation);
  await expect(firstRecord.locator(".record-explanation")).toBeVisible();
  await page.screenshot({
    path: "artifacts/learning-progress-mobile.png",
    fullPage: true,
  });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "学习回顾", exact: true }),
  ).toBeVisible();
});

test("the teacher API creates a localhost session that survives reload", async ({
  page,
}) => {
  expect(
    (
      await page.request.post("http://localhost:5175/api/auth/login", {
        data: { role: "teacher", password: "replace-with-a-private-local-password" },
      })
    ).status(),
  ).toBe(200);
  await page.goto("http://localhost:5175/teacher");
  await expect(
    page.getByRole("heading", { name: "周练概览" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "周练概览" }),
  ).toBeVisible();
  const me = await page.request.get("http://localhost:5175/api/auth/me");
  expect(me.status()).toBe(200);
  expect((await me.json()).role).toBe("teacher");
  expect(
    (await page.request.post("http://localhost:5175/api/auth/logout")).status(),
  ).toBe(200);
});

test("information UI is read-only while the protected management API preserves content versions", async ({
  page,
}) => {
  expect(
    (
      await page.request.post("/api/auth/login", {
        data: { role: "teacher", password: "replace-with-a-private-local-password" },
      })
    ).status(),
  ).toBe(200);
  await page.goto("/teacher");
  await page.getByRole("link", { name: "周练错题与讲评" }).click();
  await expect(
    page.getByRole("heading", { name: "把反馈，带回课堂。" }),
  ).toBeVisible();
  await expect(
    page.locator("article").filter({ hasText: "内外方位辨析" }),
  ).toBeVisible();
  await page.screenshot({
    path: "artifacts/teacher-desktop.png",
    fullPage: true,
  });
  const report = await (
    await page.request.get("/api/teacher/report?cohort=demo")
  ).json();
  expect(report.participants).toBe(15);
  expect(
    report.students.find((s: { id: string }) => s.id === "01").corrected,
  ).toBe(2);
  expect((await page.request.get("/api/week")).status()).toBe(403);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /周计划与题库|班级与账号/ }),
  ).toHaveCount(0);
  const preset = await (
    await page.request.get("/api/teacher/planned-week")
  ).json();
  expect(preset.week_id).toBe("demo-G7-U3-W2");
  expect(preset.study_plan.study_week).toBe(9);
  expect(
    (await (await page.request.get("/api/teacher/content")).json()).week_id,
  ).toBe(raw.week_id);
  const invalid = await page.request.post("/api/teacher/import", {
    data: {
      content: { ...raw, week_id: "invalid", stage1_base: [] },
      confirmed: true,
    },
  });
  expect(invalid.status()).toBe(400);
  const misplacedOrder = await page.request.post("/api/teacher/import", {
    data: {
      confirmed: true,
      preview: true,
      content: {
        ...raw,
        stage1_base: [
          {
            ...raw.stage1_base[0],
            type: "order",
            tokens: ["There", "is", "a book", "."],
            answer: ["There", "is", "a book", "."],
          },
        ],
      },
    },
  });
  expect(misplacedOrder.status()).toBe(400);
  expect((await misplacedOrder.json()).error).toContain("天梯拓展");
  const next = { ...preset, week_id: "e2e-next-week" };
  expect(
    (
      await page.request.post("/api/teacher/import", {
        data: { content: next, confirmed: true, preview: true },
      })
    ).status(),
  ).toBe(200);
  expect(
    (
      await page.request.post("/api/teacher/import", {
        data: { content: next, confirmed: true },
      })
    ).status(),
  ).toBe(201);
  expect((await page.request.get("/api/teacher/planned-week")).status()).toBe(
    404,
  );
  const conflict = await page.request.post("/api/teacher/import", {
    data: { content: next, confirmed: true },
  });
  expect(conflict.status()).toBe(409);
  expect(
    (
      await page.request.post("/api/teacher/roster", {
        data: [{ id: "101", alias: "小海獭", pin: "583729" }],
      })
    ).status(),
  ).toBe(201);
  await page.getByLabel("统计数据范围").selectOption("real");
  await page.getByRole("button", { name: "刷新反馈", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "101 小海獭", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/teacher-mobile.png",
    fullPage: true,
  });
});

test("auth rejects cross-site mutations and invalid credentials", async ({
  request,
}) => {
  expect((await request.get("/api/teacher/content")).status()).toBe(401);
  const wrong = await request.post("/api/auth/login", {
    data: { role: "student", id: "01", pin: "0000" },
  });
  expect(wrong.status()).toBe(401);
  const cross = await request.post("/api/auth/login", {
    headers: { Origin: "https://unrelated.example" },
    data: { role: "teacher", password: "replace-with-a-private-local-password" },
  });
  expect(cross.status()).toBe(403);
  for (let i = 0; i < 10; i++) {
    const failed = await request.post("/api/auth/login", {
      data: { role: "student", id: "999999", pin: "0000" },
    });
    expect(failed.status()).toBe(401);
  }
  const limited = await request.post("/api/auth/login", {
    data: { role: "student", id: "999999", pin: "0000" },
  });
  expect(limited.status()).toBe(429);
  const legitimate = await request.post("/api/auth/login", {
    data: { role: "student", id: "101", pin: "583729" },
  });
  expect(legitimate.status()).toBe(200);
  const savedCookie = (await request.storageState()).cookies.find(
    (c) => c.name === "wl_session",
  )!;
  await request.post("/api/auth/logout");
  expect((await request.get("/api/auth/me")).status()).toBe(401);
  expect(
    (
      await request.get("/api/auth/me", {
        headers: { Cookie: `wl_session=${savedCookie.value}` },
      })
    ).status(),
  ).toBe(401);
});
