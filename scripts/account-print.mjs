import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const generated = execFileSync(
  "python",
  ["-X", "utf8", "scripts/account-print.py", ...args],
  {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  },
);
const report = JSON.parse(generated.trim());
const outputIndex = args.indexOf("--output");
const inputIndex = args.indexOf("--input");
const output =
  outputIndex >= 0
    ? resolve(root, args[outputIndex + 1])
    : resolve(
        root,
        inputIndex >= 0 ? args[inputIndex + 1] : "其他材料",
        "账号打印单",
      );
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
});
try {
  const page = await browser.newPage({
    viewport: { width: 794, height: 1123 },
    deviceScaleFactor: 1,
  });
  await page.emulateMedia({ media: "print" });
  for (const job of report.pdf_jobs) {
    await page.goto(pathToFileURL(resolve(output, `${job.stem}.html`)).href);
    await page.evaluate(() => document.fonts.ready);
    const checks = await page.evaluate(() => {
      const sheets = [...document.querySelectorAll(".sheet")];
      const qrs = [...document.querySelectorAll(".entry-qr")];
      const invalidQr = qrs.some(
        (qr) =>
          !qr.complete ||
          qr.naturalWidth === 0 ||
          qr.getBoundingClientRect().width < 80,
      );
      const clipped = [
        ...document.querySelectorAll(".account-card, .sheet"),
      ].some(
        (element) =>
          element.scrollHeight > element.clientHeight + 2 ||
          element.scrollWidth > element.clientWidth + 2,
      );
      const outside = sheets.some((sheet) =>
        [...sheet.children].some(
          (child) =>
            child.getBoundingClientRect().bottom >
            sheet.getBoundingClientRect().bottom + 2,
        ),
      );
      return {
        pages: sheets.length,
        cards: document.querySelectorAll(".account-card").length,
        clipped,
        outside,
        qr_count: qrs.length,
        invalidQr,
      };
    });
    if (
      checks.pages !== job.pages ||
      checks.cards !== job.cards ||
      checks.clipped ||
      checks.outside ||
      checks.invalidQr ||
      checks.qr_count !== (report.qr_enabled ? job.cards : 0)
    )
      throw new Error(
        `Print layout failed: ${job.stem} ${JSON.stringify(checks)}`,
      );
    await page.pdf({
      path: resolve(output, `${job.stem}.pdf`),
      preferCSSPageSize: true,
      printBackground: true,
      displayHeaderFooter: false,
    });
    const pdf = readFileSync(resolve(output, `${job.stem}.pdf`));
    const pageCount = [...pdf.toString("latin1").matchAll(/\/Type\s*\/Page\b/g)]
      .length;
    if (pageCount !== job.pages)
      throw new Error(`Unexpected PDF page count: ${job.stem} (${pageCount})`);
    // A redacted proof allows checking typography without exposing the roster.
    await page.evaluate(() => {
      for (const node of document.querySelectorAll(".student-name"))
        node.textContent = "学生姓名";
      for (const node of document.querySelectorAll(".account-pin"))
        node.textContent = "123456";
      for (const sheet of [...document.querySelectorAll(".sheet")].slice(1))
        sheet.remove();
    });
    await page.locator(".sheet").screenshot({
      path: resolve(output, `${job.stem}_排版预览_已遮姓名口令.png`),
    });
  }
  report.pdf_verified = true;
  writeFileSync(
    resolve(output, "生成校验.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(
    JSON.stringify({
      students: report.students,
      classes: report.classes,
      import_batches: report.import_batches,
      pdf_pages: report.pdf_jobs.map((job) => ({
        file: `${job.stem}.pdf`,
        pages: job.pages,
      })),
      url_filled: report.url_filled,
      qr_enabled: report.qr_enabled,
      pdf_verified: report.pdf_verified,
    }),
  );
} finally {
  await browser.close();
}
