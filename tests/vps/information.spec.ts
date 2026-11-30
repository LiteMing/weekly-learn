import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { DashboardData } from "../../shared/teacher-dashboard";

test("production adapter supports credential-free demo entry and read-only information for every account", async ({
  page,
}) => {
  test.skip(
    Boolean(process.env.VPS_BASE_URL),
    "uses local disposable accounts only",
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("button", { name: "体验演示", exact: true }).click();
  await expect(page).toHaveURL(/\/memory$/);
  expect(await (await page.request.get("/api/auth/me")).json()).toMatchObject({
    role: "student",
    id: "111111",
    is_demo: true,
  });
  for (const id of ["111111", "999991"]) {
    if (id !== "111111") {
      await page.getByRole("button", { name: "退出登录" }).click();
      await page.getByLabel("学号", { exact: true }).fill(id);
      await page.getByLabel("学习口令", { exact: true }).fill("829371");
      await page
        .getByRole("button", { name: "进入本周学习", exact: true })
        .click();
      await expect(
        page.getByRole("link", { name: "信息后台", exact: true }),
      ).toBeVisible();
    }
    await page.goto("/calendar?source=information");
    await expect(
      page.getByRole("main").getByRole("heading").first(),
    ).toBeVisible();
    const cookie = (await page.context().cookies()).find(
      (c) => c.name === "wl_session",
    )!.value;
    const before = await (await page.request.get("/api/week")).json();
    await page.getByRole("link", { name: "信息后台", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "周练概览" }),
    ).toBeVisible();
    await expect(page.locator(".student-navigation")).toHaveCount(0);
    const search = page.getByLabel("搜索学生");
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await search.fill("999991");
    await page.locator(".dashboard-student").click();
    const profile = page.getByRole("dialog");
    await expect(
      profile.getByRole("heading", { name: "多周成长" }),
    ).toBeVisible();
    await expect(
      profile.getByRole("heading", { name: "作答时段" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(profile).not.toBeVisible();
    await page.goto("/teacher/login");
    await expect(page).toHaveURL(/\/teacher$/);
    for (const path of [
      "report?cohort=real",
      "report?view=dashboard",
      "student/999991/profile",
      "classes?cohort=real",
      "review?cohort=real",
      "term",
      "columns/catalog",
      "ladder/summary?cohort=real",
    ])
      expect(
        (await page.request.get("/api/teacher/" + path)).status(),
        path,
      ).toBe(200);
    await page
      .getByRole("link", { name: "学期与专栏进展", exact: true })
      .click();
    await expect(
      page.getByRole("columnheader", { name: "课本进度", exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "天梯赛季排位", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "天梯赛季排位" }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "学期与专栏进展", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "专栏进度", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator(
        'textarea,input[type="file"]:not([hidden]),input[type="checkbox"]',
      ),
    ).toHaveCount(0);
    expect(
      (await page.request.post("/api/teacher/roster", { data: [] })).status(),
    ).toBe(403);
    expect((await page.request.get("/api/teacher/ladder")).status()).toBe(403);
    await page.reload();
    await page
      .getByRole("link", {
        name: id === "111111" ? "返回演示" : "返回学习",
        exact: true,
      })
      .click();
    await expect(page).toHaveURL(/\/calendar\?source=information$/);
    expect(await (await page.request.get("/api/week")).json()).toEqual(before);
    expect(
      (await page.context().cookies()).find((c) => c.name === "wl_session")!
        .value,
    ).toBe(cookie);
    expect(await (await page.request.get("/api/auth/me")).json()).toMatchObject(
      { role: "student", id },
    );
  }
  expect(errors).toEqual([]);
});

test("local roster names are searchable and exported only in name mode", async ({
  page,
}) => {
  test.skip(Boolean(process.env.VPS_BASE_URL), "uses a local report fixture");
  const records = [
    { id: "990701", class_id: "sample-a", name: "示例周同学" },
    { id: "990801", class_id: "sample-b", name: "示例陈同学" },
    { id: "990802", class_id: "sample-a", name: "班级不符" },
  ];
  const reportRequests: string[] = [];
  page.on("request", (request) =>
    reportRequests.push(request.url() + (request.postData() ?? "")),
  );
  await page.route("**/api/teacher/report?*view=dashboard*", async (route) => {
    const response = await route.fetch();
    const data: DashboardData = await response.json();
    const base = data.students[0];
    await route.fulfill({
      response,
      json: {
        ...data,
        classes: [
          { id: "sample-a", name: "示例班 A" },
          { id: "sample-b", name: "示例班 B" },
        ],
        students: records.map(({ id }, index) => ({
          ...base,
          id,
          classId: index ? "sample-b" : "sample-a",
          className: index ? "示例班 B" : "示例班 A",
          alias: `代号${index + 1}`,
          name: null,
        })),
      },
    });
  });
  await page.goto("/teacher");
  await page.getByRole("button", { name: "体验演示" }).click();
  await expect(
    page.getByRole("button", { name: "代号1", exact: true }),
  ).toBeVisible();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "导入姓名对照" }).click(),
  ]);
  await chooser.setFiles({
    name: "姓名对照.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ schema_version: 1, records })),
  });

  const search = page.getByLabel("搜索学生");
  const classPicker = page.getByLabel("班级", { exact: true });
  const exportButton = page.getByRole("button", { name: "导出 CSV" });
  async function readExport() {
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      exportButton.click(),
    ]);
    return readFile((await file.path())!, "utf8");
  }

  await search.fill("shilizhoutongxue");
  await expect(page.locator(".dashboard-student")).toHaveText("示例周同学");
  await search.fill("");
  await classPicker.selectOption("sample-a");
  const seven = await readExport();
  expect(seven).toContain('"学号","姓名","代号","班级"');
  expect(seven).toContain('"990701","示例周同学","代号1","示例班 A"');
  expect(seven).not.toContain("990801");

  await classPicker.selectOption("sample-b");
  const eight = await readExport();
  expect(eight).toContain('"990801","示例陈同学","代号2","示例班 B"');
  expect(eight).toContain('"990802","","代号3","示例班 B"');
  expect(eight).not.toContain("990701");
  expect(eight).not.toContain("班级不符");

  await search.fill("示例陈");
  await page.getByRole("button", { name: "代号", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "代号2", exact: true }),
  ).toBeVisible();
  expect(await readExport()).not.toContain("示例陈同学");
  await page.getByRole("button", { name: "姓名", exact: true }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "代号", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "姓名", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "示例陈同学", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "管理本机名册" }).click();
  await page.getByRole("button", { name: "清除名册" }).click();
  await expect(
    page.getByRole("button", { name: "导入姓名对照" }),
  ).toBeVisible();
  expect(reportRequests.join("\n")).not.toMatch(
    /示例周同学|示例陈同学|shilizhoutongxue/,
  );
});
