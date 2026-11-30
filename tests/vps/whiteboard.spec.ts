import { expect, test } from "@playwright/test";
import { whiteboardFlow } from "../helpers/whiteboard";

test.use({
  viewport: { width: 1920, height: 1080 },
  isMobile: false,
  deviceScaleFactor: 1,
  hasTouch: true,
});
test("production whiteboard loads same-origin panes and supports the complete classroom flow", async ({
  page,
}) => {
  const response = await page.goto("/");
  expect(response!.headers()["x-frame-options"]).toBe("SAMEORIGIN");
  expect(response!.headers()["content-security-policy"]).toContain(
    "frame-ancestors 'self'",
  );
  await whiteboardFlow(page);
});
