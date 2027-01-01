/**
 * A lesson description put back from unsaved work waits for Keep or
 * Discard. The lesson card's Save does not send it before the answer (it
 * says so); after Keep, Save sends it and it stays.
 */
import type { Page } from "@playwright/test";

import { storedDrafts } from "./support/kept-work";
import { expect, test } from "./support/test";

const TEXT = "Steep for three minutes.";
const DESCRIPTION = "lesson.description";
const STORED = { timeout: 20_000 };
const WAITS =
  "Your kept changes wait for Keep or Discard at the top of the page. Answer that first, then try again.";

function description(page: Page) {
  return page.getByRole("textbox", { name: "Lesson Description" });
}

/**
 * Opens lesson 1's card on the curriculum. A card with restored work may
 * already be open: it is clicked only while its description is not shown.
 */
async function openCard(page: Page) {
  await expect(async () => {
    if (!(await description(page).isVisible())) {
      await page.getByText("1. Lesson 1").click({ timeout: 5_000 });
    }
    await expect(description(page)).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 90_000 });
}

test("Save on a lesson card sends a restored description only after Keep", async ({
  page,
  academy,
}) => {
  // The course editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const lessonId = course.lessons[0]!.id;
  await academy.signInAsAdmin();

  // ---------------------------- a description typed, and not saved
  await page.goto(`/courses/${course.id}/edit/curriculum`);
  await openCard(page);
  await description(page).click();
  await page.keyboard.type(TEXT);
  // Only the stored description lets the reload keep it.
  await expect
    .poll(() => storedDrafts(page, lessonId, DESCRIPTION), STORED)
    .toContainEqual(expect.stringContaining(TEXT));
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();

  // ------------------- opened again: put back, and waiting for the answer
  await expect(
    page.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible({ timeout: 90_000 });
  await openCard(page);
  await expect(description(page)).toContainText(TEXT);

  // ----------- Save before the answer: nothing is sent, and it says so
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes(lessonId)) {
      sent.push(`${request.method()} ${request.url()}`);
    }
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(WAITS)).toBeVisible();
  await expect(
    page.getByText("Lesson changes saved successfully."),
  ).toHaveCount(0);
  expect(sent).toEqual([]);
  await expect(
    page.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible();

  // ------------------------------------- Keep, then Save sends it
  await page.getByRole("button", { name: "Keep", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Lesson changes saved successfully."),
  ).toBeVisible({ timeout: 60_000 });
  expect(sent.length).toBeGreaterThan(0);
  // Saved: nothing is left in storage to be offered again.
  await expect
    .poll(() => storedDrafts(page, lessonId, DESCRIPTION), STORED)
    .toEqual([]);

  // ---------------------------------------- and it is still there after
  await page.reload();
  await openCard(page);
  await expect(description(page)).toContainText(TEXT);
  await expect(page.getByText(/Restored your unsaved changes/u)).toHaveCount(0);
});
