/**
 * The menu at the foot of the screen on a phone goes as the reader scrolls
 * down, also when they scroll before the screen has drawn the page once (a
 * slow phone, just turned upright).
 */
import { expect, test } from "./support/test";

test.use({ viewport: { width: 844, height: 390 } });

test("the phone's menu hides on the very first scroll", async ({ page }) => {
  // Stands in for the slow phone: from `holdFrames` on, no frame is drawn
  // until the page has been scrolled.
  await page.addInitScript(() => {
    const request = window.requestAnimationFrame.bind(window);
    Object.assign(window, {
      holdFrames: () => {
        const held: FrameRequestCallback[] = [];
        window.requestAnimationFrame = (callback) => -held.push(callback);
        const drawOnceScrolled = () => {
          if (window.scrollY <= 60) return void setTimeout(drawOnceScrolled, 5);
          window.requestAnimationFrame = request;
          request((time) => held.forEach((callback) => callback(time)));
        };
        drawOnceScrolled();
      },
    });
  });

  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute(
    "data-app-hydrated",
    "true",
  );
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  const menu = page.getByRole("navigation", { name: /mobile navigation$/u });
  await page.mouse.move(195, 300);

  await page.evaluate(() => {
    (window as unknown as { holdFrames: () => void }).holdFrames();
  });
  await page.setViewportSize({ width: 390, height: 700 });
  await expect(menu).toBeVisible();
  await page.waitForFunction(
    () => document.documentElement.scrollHeight > window.innerHeight + 120,
    undefined,
    { polling: 50 },
  );
  await page.mouse.wheel(0, 120);

  await expect(menu).toBeHidden();
});
