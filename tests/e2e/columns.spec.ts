import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import rawColumns from "../../content/learning-columns.json" with { type: "json" };
import {
  learningColumnSchema,
  type ColumnDetail,
  type ColumnLessonResponse,
} from "../../shared/columns";

const column = learningColumnSchema.parse(rawColumns[0]);
const pronunciation = learningColumnSchema.parse(rawColumns[1]);
test.use({
  viewport: { width: 390, height: 844 },
  extraHTTPHeaders: { "cf-connecting-ip": "e2e-learning-columns" },
});

async function createStudent(teacher: APIRequestContext, id: string) {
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
        data: [{ id, alias: "专栏体验", pin: "583729" }],
      })
    ).status(),
  ).toBe(201);
}
async function login(page: Page, id: string, path = "/") {
  await page.goto(path);
  await page.getByLabel("学号", { exact: true }).fill(id);
  await page.getByLabel("学习口令", { exact: true }).fill("583729");
  await page.getByRole("button", { name: "进入本周学习", exact: true }).click();
}
async function fits(page: Page) {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

test("six literacy lessons work on mobile, resume, play audio, print and keep weekly records unchanged", async ({
  page,
  playwright,
}) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // A LAN HTTP browser has getRandomValues but may not expose randomUUID.
  await page.addInitScript(() => {
    Object.defineProperty(window.crypto, "randomUUID", { value: undefined });
  });
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-column-teacher" },
  });
  await createStudent(teacher, "906701");
  try {
    await login(page, "906701");
    await expect(
      page.getByRole("link", { name: "学习专栏", exact: true }),
    ).toHaveCount(1);
    const entry = page
      .getByRole("navigation", { name: "主导航", exact: true })
      .getByRole("link", { name: "学习专栏", exact: true });
    await expect(page.locator(".site-header nav")).toHaveCount(0);
    await fits(page);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(entry).toBeInViewport();
      const entryBounds = await entry.boundingBox();
      const navBounds = await page
        .getByRole("navigation", { name: "主导航", exact: true })
        .boundingBox();
      expect(entryBounds).not.toBeNull();
      expect(navBounds).not.toBeNull();
      expect(entryBounds!.height).toBeGreaterThanOrEqual(44);
      expect(navBounds!.y + navBounds!.height).toBe(844);
      expect(entryBounds!.y).toBeGreaterThanOrEqual(navBounds!.y);
      await page.screenshot({
        path: `artifacts/columns-bottom-entry-${width}.png`,
        fullPage: true,
      });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const weekBefore = await (
      await page.request.get("/api/learning-path")
    ).json();
    await page.getByRole("link", { name: "学习专栏", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "学习专栏", exact: true }),
    ).toBeVisible();
    await expect(entry).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("navigation", { name: "主导航", exact: true }),
    ).toHaveCount(1);
    await expect(page.locator(".column-catalog-item").nth(0)).toContainText(
      "英语起步",
    );
    await expect(page.locator(".column-catalog-item").nth(1)).toContainText(
      "英语读音",
    );
    await fits(page);
    await page.screenshot({
      path: "artifacts/columns-catalog-mobile.png",
      fullPage: true,
    });
    await page
      .locator(".column-catalog-item")
      .filter({ hasText: "英语起步" })
      .click();
    await expect(page).toHaveURL(/\/lessons\/first-letters\?/);
    await expect(page.locator(".column-lesson-list")).toHaveCount(0);
    for (const [lessonIndex, lesson] of column.lessons.entries()) {
      await expect(page).toHaveURL(new RegExp(`/lessons/${lesson.id}\\?`));
      const notice = page.locator(".column-lesson-notice");
      await expect(notice).toBeVisible();
      await expect(notice).toContainText(`第 ${lessonIndex + 1} 小课`);
      await expect(notice).toContainText(lesson.title);
      await expect(notice.getByRole("button")).toHaveCount(0);
      if (lessonIndex === 0) {
        await page.screenshot({
          path: "artifacts/columns-lesson-notice-mobile.png",
          fullPage: true,
        });
        await expect(notice).toBeHidden({ timeout: 5000 });
      }
      for (const [stepIndex, step] of lesson.steps.entries()) {
        await expect(
          page.getByRole("heading", {
            level: 1,
            name: step.title,
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: /提交答案|下一题/ }),
        ).toHaveCount(0);
        if (step.kind === "explain" && step.letters) {
          await page.locator(".letter-picker button").last().click();
          await expect(
            page.locator(".letter-demonstration svg"),
          ).toHaveAttribute(
            "aria-label",
            `${step.letters.at(-1)} 的四线格写法`,
          );
          if (lessonIndex === 0) {
            await fits(page);
            await page.screenshot({
              path: "artifacts/columns-letters-mobile.png",
              fullPage: true,
            });
            await page.reload();
            await expect(
              page.getByRole("heading", { name: step.title, exact: true }),
            ).toBeVisible();
            await page.goto("/columns");
            await page
              .locator(".column-catalog-item")
              .filter({ hasText: "英语起步" })
              .click();
            await expect(
              page.getByRole("heading", { name: step.title, exact: true }),
            ).toBeVisible();
          }
        }
        if (step.kind === "listen") {
          const source = step.clips[0].src;
          const audio = await page.request.get(source);
          expect(audio.status()).toBe(200);
          expect((await audio.body()).byteLength).toBeGreaterThan(1000);
          await page.locator(".audio-clip").first().click();
          await expect
            .poll(() =>
              page
                .locator("audio")
                .first()
                .evaluate((el) => (el as HTMLAudioElement).readyState),
            )
            .toBeGreaterThanOrEqual(2);
          await expect
            .poll(() =>
              page
                .locator("audio")
                .first()
                .evaluate((el) => (el as HTMLAudioElement).duration),
            )
            .toBeGreaterThan(0);
          if (lessonIndex === 0 && step.id === "letter-sounds")
            await page.screenshot({
              path: "artifacts/columns-audio-mobile.png",
              fullPage: true,
            });
        }
        if (step.kind === "paper") {
          await fits(page);
          await expect(page.getByText("书写正确", { exact: true })).toHaveCount(
            0,
          );
          const concealed = page.locator(".paper-reveal");
          if (await concealed.count()) {
            await expect(
              concealed.first().locator(".paper-sample"),
            ).not.toBeVisible();
            await concealed.first().locator("summary").click();
            await expect(
              concealed.first().locator(".paper-sample"),
            ).toBeVisible();
          }
          if (lessonIndex === 0) {
            await page.screenshot({
              path: "artifacts/columns-paper-mobile.png",
              fullPage: true,
            });
            const opened = page.waitForEvent("popup");
            await page
              .getByRole("link", { name: "打印这一课的练习纸" })
              .click();
            const print = await opened;
            await expect(
              print.getByRole("heading", { name: lesson.title, exact: true }),
            ).toBeVisible();
            expect(await print.locator(".print-writing-lines").count()).toBe(6);
            await print.emulateMedia({ media: "print" });
            await expect(print.locator(".student-navigation")).toBeHidden();
            await print.screenshot({
              path: "artifacts/columns-print-sheet.png",
              fullPage: true,
            });
            await print.close();
          }
        }
        if (step.kind === "practice") {
          if (lessonIndex === 0 && step.id === "match-m") {
            await page.getByRole("button", { name: "A", exact: true }).click();
            await expect(page.locator(".column-feedback.hint")).toBeVisible();
            await expect(
              page.getByRole("heading", { name: step.title, exact: true }),
            ).toBeVisible();
          }
          if (step.clips) {
            await expect(
              page.getByRole("button", { name: "播放练习声音", exact: true }),
            ).toBeVisible();
            await expect(page.locator(".audio-clip-word")).toContainText(
              "听声音",
            );
          }
          if (step.question.type === "choice")
            await page
              .getByRole("button", { name: step.question.answer, exact: true })
              .click();
          else if (step.question.type === "cloze") {
            for (const value of step.question.answer)
              await page
                .getByRole("button", { name: value, exact: true })
                .click();
          }
          const next = lesson.steps[stepIndex + 1];
          if (next)
            await expect(
              page.getByRole("heading", { name: next.title, exact: true }),
            ).toBeVisible();
          if (lessonIndex === 0 && step.id === "match-m") {
            await page
              .getByRole("button", { name: "上一步", exact: true })
              .click();
            await expect(
              page.locator(".column-feedback.correct"),
            ).toBeVisible();
            await expect(
              page
                .getByRole("group", { name: "答案选项" })
                .getByRole("button")
                .nth(1),
            ).toBeDisabled();
            await page
              .getByRole("button", { name: "继续", exact: true })
              .click();
          }
        } else {
          if (lessonIndex === 0 && step.kind === "paper") {
            await page.route(
              "**/api/columns/english-start/lessons/first-letters/complete",
              (route) =>
                route.fulfill({
                  status: 503,
                  contentType: "application/json",
                  body: JSON.stringify({ error: "保存暂未完成，请重试" }),
                }),
              { times: 1 },
            );
            await page
              .getByRole("button", { name: "练好了", exact: true })
              .click();
            await expect(
              page.getByText("保存暂未完成，请重试", { exact: true }),
            ).toBeVisible();
            await expect(page).toHaveURL(/\/lessons\/first-letters\?/);
            await expect(
              page.getByRole("heading", { name: step.title, exact: true }),
            ).toBeVisible();
          }
          await page
            .getByRole("button", {
              name:
                step.kind === "paper"
                  ? "练好了"
                  : step.kind === "listen"
                    ? "跟读过了"
                    : "继续",
              exact: true,
            })
            .click();
        }
      }
      if (lessonIndex < column.lessons.length - 1) {
        await expect(page).toHaveURL(
          new RegExp(`/lessons/${column.lessons[lessonIndex + 1].id}\\?`),
        );
        await expect(page.locator(".column-finished")).toHaveCount(0);
        await expect(
          page.getByRole("link", { name: "接着学下一课" }),
        ).toHaveCount(0);
        if (lessonIndex === 0) {
          await page
            .getByRole("button", { name: "上一步", exact: true })
            .click();
          await expect(
            page.getByRole("heading", {
              name: lesson.steps.at(-1)!.title,
              exact: true,
            }),
          ).toBeVisible();
          await expect(page.locator(".column-lesson-notice")).toContainText(
            "第 1 小课",
          );
          await page.getByRole("button", { name: "继续", exact: true }).click();
          await expect(page).toHaveURL(
            new RegExp(`/lessons/${column.lessons[1].id}\\?`),
          );
        }
      } else {
        await expect(
          page.getByText("这一段，学完了", { exact: true }),
        ).toBeVisible();
      }
      const overview = (await (
        await page.request.get("/api/columns/english-start")
      ).json()) as ColumnDetail;
      expect(
        overview.lessons.filter((l) => l.completed_steps === l.total_steps),
      ).toHaveLength(lessonIndex + 1);
    }
    await page.getByRole("link", { name: "回到专栏目录" }).click();
    await expect(page.getByText("已学 6/6 课", { exact: true })).toBeVisible();
    expect(await (await page.request.get("/api/learning-path")).json()).toEqual(
      weekBefore,
    );
    await page.reload();
    await expect(page.getByText("已学 6/6 课", { exact: true })).toBeVisible();
    await page.screenshot({
      path: "artifacts/columns-completed-mobile.png",
      fullPage: true,
    });
    await page.getByRole("button", { name: "退出登录", exact: true }).click();
    await page.goto("/teacher/columns");
    await page
      .getByLabel("教师密码", { exact: true })
      .fill("replace-with-a-private-local-password");
    await page
      .getByRole("button", { name: "进入教师工作台", exact: true })
      .click();
    await expect(page).toHaveURL(/\/teacher\/columns$/);
    const student = page
      .locator(".column-report-list > li")
      .filter({ hasText: "906701" });
    await expect(student).toContainText("已学 6/6 课");
    await student.locator("summary").click();
    await expect(
      student.getByRole("button", { name: "记一次核查" }),
    ).toHaveCount(0);
    await expect(student.getByText("待核查", { exact: true })).toHaveCount(6);
    const paper = column.lessons[0].steps.find(
      (step) => step.kind === "paper",
    )!;
    expect(
      (
        await teacher.post("/api/teacher/columns/check?cohort=real", {
          data: {
            student_id: "906701",
            column_id: column.id,
            lesson_id: column.lessons[0].id,
            version: column.lessons[0].version,
            step_id: paper.id,
          },
        })
      ).status(),
    ).toBe(200);
    await page.getByRole("button", { name: "刷新", exact: true }).click();
    await student.locator("summary").click();
    await expect(student.getByText("已核查", { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await teacher.dispose();
  }
});

test("pronunciation is a separate second column with audible contrasts, tap answers and independent resume", async ({
  page,
  playwright,
}) => {
  test.setTimeout(120000);
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-pronunciation-teacher" },
  });
  await createStudent(teacher, "906703");
  try {
    await login(page, "906703", "/columns");
    await page
      .locator(".column-catalog-item")
      .filter({ hasText: "英语读音" })
      .click();
    await expect(page).toHaveURL(/\/lessons\/names-and-sounds\?/);
    await expect(page.locator(".column-lesson-list")).toHaveCount(0);
    const weeklyBefore = await (
      await page.request.get("/api/learning-path")
    ).json();
    for (const [lessonIndex, lesson] of pronunciation.lessons.entries()) {
      for (const [stepIndex, step] of lesson.steps.entries()) {
        await expect(
          page.getByRole("heading", {
            name: step.title,
            level: 1,
            exact: true,
          }),
        ).toBeVisible();
        if (lessonIndex === 0 && stepIndex === 1) {
          await page.reload();
          await expect(
            page.getByRole("heading", {
              name: step.title,
              level: 1,
              exact: true,
            }),
          ).toBeVisible();
        }
        if (step.kind === "listen" || step.kind === "practice") {
          const clips = step.clips || [];
          for (const [index, clip] of clips.entries()) {
            const resource = await page.request.get(clip.src);
            expect(resource.status()).toBe(200);
            expect((await resource.body()).byteLength).toBeGreaterThan(1000);
            await page.locator(".audio-clip").nth(index).click();
            await expect
              .poll(() =>
                page
                  .locator("audio")
                  .evaluate((a) => (a as HTMLAudioElement).readyState),
              )
              .toBeGreaterThanOrEqual(2);
            await expect
              .poll(() =>
                page
                  .locator("audio")
                  .evaluate((a) => (a as HTMLAudioElement).duration),
              )
              .toBeGreaterThan(0);
          }
        }
        if (step.kind === "listen") {
          await page
            .getByRole("button", { name: "正常速度", exact: true })
            .click();
          await expect(
            page.getByRole("button", { name: "慢速播放", exact: true }),
          ).toHaveAttribute("aria-pressed", "true");
          expect(
            await page
              .locator("audio")
              .evaluate((a) => (a as HTMLAudioElement).playbackRate),
          ).toBe(0.8);
          if (lessonIndex === 1 && stepIndex === 1) {
            await fits(page);
            await page.screenshot({
              path: "artifacts/columns-pronunciation-audio.png",
              fullPage: true,
            });
          }
          await page
            .getByRole("button", { name: "跟读过了", exact: true })
            .click();
        } else if (
          step.kind === "practice" &&
          step.question.type === "choice"
        ) {
          await expect(page.locator(".audio-clip-word")).toContainText(
            "听声音",
          );
          await expect(page.locator(".audio-clip-word")).not.toContainText(
            step.clips![0].text,
          );
          await expect(
            page.getByRole("button", { name: /提交答案|下一题/ }),
          ).toHaveCount(0);
          if (lessonIndex === 0) {
            const wrong = step.question.options.find(
              (o) => o !== step.question.answer,
            )!;
            await page
              .getByRole("button", { name: wrong, exact: true })
              .click();
            await expect(page.locator(".column-feedback.hint")).toBeVisible();
          }
          await page
            .getByRole("button", { name: step.question.answer, exact: true })
            .click();
        } else {
          await page.getByRole("button", { name: "继续", exact: true }).click();
        }
      }
      if (lessonIndex < pronunciation.lessons.length - 1) {
        await expect(page).toHaveURL(
          new RegExp(
            `/lessons/${pronunciation.lessons[lessonIndex + 1].id}\\?`,
          ),
        );
        await expect(page.locator(".column-finished")).toHaveCount(0);
        if (lessonIndex === 0) {
          const path =
            "/api/columns/english-pronunciation/lessons/names-and-sounds?version=1";
          const before = (await (
            await page.request.get(path)
          ).json()) as ColumnLessonResponse;
          await page
            .getByRole("button", { name: "上一步", exact: true })
            .click();
          await expect(page.locator(".column-feedback.correct")).toBeVisible();
          await page.getByRole("button", { name: "继续", exact: true }).click();
          await expect(page).toHaveURL(/\/lessons\/ship-and-sheep\?/);
          const after = (await (
            await page.request.get(path)
          ).json()) as ColumnLessonResponse;
          expect(after.responses).toEqual(before.responses);
          await page.goto("/columns");
          await page
            .locator(".column-catalog-item")
            .filter({ hasText: "英语读音" })
            .click();
          await expect(page).toHaveURL(/\/lessons\/ship-and-sheep\?/);
          await expect(
            page.getByRole("heading", {
              name: pronunciation.lessons[1].steps[0].title,
              exact: true,
            }),
          ).toBeVisible();
          await page.screenshot({
            path: "artifacts/columns-continuous-mobile.png",
            fullPage: true,
          });
        }
      } else {
        await expect(
          page.getByText("这一段，学完了", { exact: true }),
        ).toBeVisible();
      }
    }
    await page.getByRole("link", { name: "回到专栏目录", exact: true }).click();
    await expect(page.getByText("已学 6/6 课", { exact: true })).toBeVisible();
    const literacy = (await (
      await page.request.get("/api/columns/english-start")
    ).json()) as ColumnDetail;
    expect(literacy.lessons.every((l) => l.completed_steps === 0)).toBe(true);
    expect(await (await page.request.get("/api/learning-path")).json()).toEqual(
      weeklyBefore,
    );
  } finally {
    await teacher.dispose();
  }
});

test("an inquiry column can be imported and learned with a private reflection and no quiz", async ({
  page,
  playwright,
}) => {
  const teacher = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:5175",
    extraHTTPHeaders: { "cf-connecting-ip": "e2e-column-inquiry-teacher" },
  });
  await createStudent(teacher, "906702");
  try {
    const inquiry = {
      ...column,
      id: "inquiry-preview",
      title: "观察与表达",
      category: "主题探讨",
      subject: "综合实践",
      subtitle: "先观察，再说说自己的理由。",
      cover_text: "?",
      status: "published",
      lessons: [
        {
          ...column.lessons[0],
          id: "signs",
          title: "校园指示牌",
          status: "published",
          steps: [
            {
              id: "observe",
              kind: "explain",
              title: "先观察一个问题",
              instruction: "想起你在校园看到的标识。",
              paragraphs: ["怎样让第一次来学校的人看懂指示牌？"],
            },
            {
              id: "reflect",
              kind: "reflection",
              title: "说说你的想法",
              instruction: "把理由写清楚。",
              prompt: "你会怎样改进校园指示牌？",
              max_length: 500,
            },
          ],
        },
      ],
    };
    expect(
      (
        await teacher.post("/api/teacher/columns/import", { data: inquiry })
      ).status(),
    ).toBe(201);
    await login(page, "906702", "/columns/inquiry-preview");
    await expect(
      page.getByRole("heading", { name: "观察与表达", exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "开始学习", exact: true }).click();
    await page.getByRole("button", { name: "继续", exact: true }).click();
    await page
      .getByRole("textbox")
      .fill("我会先写清方向，再找一位没来过学校的同学试读。");
    await fits(page);
    await page.screenshot({
      path: "artifacts/columns-inquiry-mobile.png",
      fullPage: true,
    });
    await page.getByRole("button", { name: "保存并继续", exact: true }).click();
    await expect(
      page.getByText("这一段，学完了", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "回看这一课", exact: true }).click();
    await page.getByRole("button", { name: "继续", exact: true }).click();
    await expect(page.getByRole("textbox")).toHaveValue(
      "我会先写清方向，再找一位没来过学校的同学试读。",
    );
    const response = (await (
      await page.request.get(
        "/api/columns/inquiry-preview/lessons/signs?version=1",
      )
    ).json()) as ColumnLessonResponse;
    expect(response.responses.reflect).not.toHaveProperty("correct");
  } finally {
    await teacher.dispose();
  }
});
