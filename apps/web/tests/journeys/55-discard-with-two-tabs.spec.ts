/**
 * Two tabs of the Edit lesson page each left different unsaved text in the
 * lesson's description and were closed. Opening the page again offers the
 * newer text; Discard takes the other tab's older text with it, so after a
 * reload nothing is offered again.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

const FIRST = "Words typed in the first tab.";
const SECOND = "Words typed in the second tab.";

function description(page: Page) {
  return page.getByRole("textbox", { name: "Lesson Description" });
}

function restoredNotice(page: Page) {
  return page.getByText(/Restored your unsaved changes from/u);
}

test("Discard also removes the text another closed tab left in the same box", async ({
  page,
  academy,
}) => {
  // The editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const lessonPage = `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=description`;
  const context = page.context();

  // --------------------------- the first tab types, and does not save
  await page.goto(lessonPage);
  await expect(description(page)).toBeVisible({ timeout: 90_000 });
  await description(page).click();
  await page.keyboard.type(FIRST);
  // Long enough for the typing to reach the disk.
  await page.waitForTimeout(1_500);

  // ----------------------- a second tab, open at the same time, types more
  const second = await context.newPage();
  await second.goto(lessonPage);
  await expect(
    second.getByText("This lesson is also open in another tab."),
  ).toBeVisible({ timeout: 90_000 });
  await description(second).click();
  await second.keyboard.type(SECOND);
  await second.waitForTimeout(1_500);

  // ------------------------------------------------ both tabs are closed
  await second.close();
  await page.close();

  // ------------------- opened again: the newer text is offered, then Discard
  const again = await context.newPage();
  await again.goto(lessonPage);
  await expect(restoredNotice(again)).toBeVisible({ timeout: 90_000 });
  await expect(description(again)).toContainText(SECOND);
  await again.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(restoredNotice(again)).toHaveCount(0);
  await expect(description(again)).not.toContainText("Words typed");

  // ---------------------------- after a reload nothing comes back, not even
  // the first tab's older text
  await again.reload();
  await expect(description(again)).toBeVisible({ timeout: 90_000 });
  // The kept work is read as the page opens; give it the time to show.
  await again.waitForTimeout(1_500);
  await expect(restoredNotice(again)).toHaveCount(0);
  await expect(description(again)).not.toContainText("Words typed");
});
