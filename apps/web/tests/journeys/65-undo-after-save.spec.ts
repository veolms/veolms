/**
 * Undo on the Edit lesson page goes on working after Save: a lesson title
 * changed and saved can be undone, the undoing waits as one change ("Save ·
 * 1"), and once it is saved the old title is what the page shows after a
 * reload.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

const OLD_TITLE = "Streams from the start";
const NEW_TITLE = "Streams, renamed";

/** The header's Save: named "Save" whatever it counts. */
function saveButton(page: Page) {
  return page.getByRole("button", { name: "Save", exact: true });
}

function saveState(page: Page) {
  return page.getByRole("status", { name: "Save state" });
}

test("Undo after Save puts the old title back", async ({ page, academy }) => {
  // The editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    lessons: [{ title: OLD_TITLE, preview: true }],
  });
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}`,
  );

  // ---------------------------------------- a new title, saved
  await page
    .getByRole("button", { name: "Edit lesson title" })
    .click({ timeout: 90_000 });
  const title = page.getByRole("textbox", { name: "Lesson title" });
  await title.fill(NEW_TITLE);
  await title.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: NEW_TITLE }),
  ).toBeVisible();
  await saveButton(page).click();
  await expect(saveState(page)).toContainText("Saved", { timeout: 60_000 });

  // ------------------------------- Undo: one change waiting to be saved
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(saveButton(page)).toContainText("Save · 1");
  await saveButton(page).click();
  await expect(saveState(page)).toContainText("Saved", { timeout: 60_000 });

  // ----------------------------------- after a reload, the old title
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: OLD_TITLE }),
  ).toBeVisible({
    timeout: 90_000,
  });
  await expect(
    page.getByRole("heading", { level: 1, name: NEW_TITLE }),
  ).toHaveCount(0);
});
