/**
 * The certificate's "Completion required" share is a dial on Edit Course's
 * Extras page. Staff turn it with the keyboard (Home goes to 50, PageUp adds
 * 10, ArrowRight adds 1) to 85. The dial saves on its own once it rests, the
 * top bar says "All saved", and after a reload the dial shows 85 again.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

/** The top bar's save words. */
function saveState(page: Page, words: string) {
  return page
    .getByRole("status", { name: "Save state" })
    .getByText(words, { exact: true });
}

test("staff turn the pass-mark dial with the keyboard to 85, and it stays after a reload", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Pass-mark dial journey",
    status: "published",
  });
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/courses/${course.id}/edit/extras`);

  const certificate = page.getByRole("switch", { name: "Toggle certificate" });
  await expect(certificate).toBeVisible({ timeout: 90_000 });
  if ((await certificate.getAttribute("aria-checked")) === "false") {
    await certificate.click();
    await expect(saveState(page, "All saved")).toBeVisible();
  }

  const dial = page.getByRole("slider", { name: "Completion required" });
  // The top bar may still say "All saved" from the switch, so wait for the
  // dial's own save of 85 before reloading.
  const saved85 = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response
        .url()
        .endsWith(`/certificates/admin/courses/${course.id}/settings`) &&
      response.request().postDataJSON()?.thresholdPercent === 85,
  );
  await dial.focus();
  await page.keyboard.press("Home");
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("PageUp");
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowRight");
  await expect(dial).toHaveAttribute("aria-valuenow", "85");
  await expect(dial).toHaveAttribute("aria-valuetext", "85 percent of lessons");
  expect((await saved85).ok()).toBe(true);
  await expect(saveState(page, "All saved")).toBeVisible();

  await page.reload();
  const turned = page.getByRole("slider", { name: "Completion required" });
  await expect(turned).toHaveAttribute("aria-valuenow", "85", {
    timeout: 90_000,
  });
  await expect(turned).toHaveAttribute(
    "aria-valuetext",
    "85 percent of lessons",
  );
});
