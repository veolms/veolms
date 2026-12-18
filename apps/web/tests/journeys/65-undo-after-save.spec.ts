/**
 * Undo on the Edit lesson page goes on working after Save: a lesson title
 * changed and saved can be undone, the undoing waits as one change ("Save ·
 * 1"), and once it is saved the old title is what the page shows after a
 * reload.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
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

test("Undo of deleted notes works even when reading them again fails once", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const lessonId = course.lessons[0]!.id;
  const made = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId,
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Notes that were deleted." }],
          },
        ],
      },
      publish: false,
    }),
  });
  if (!made.ok) throw new Error(`Lesson notes: ${await made.text()}`);
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}?part=notes`);
  const notes = page.getByRole("textbox", { name: "Lesson notes" });
  await expect(notes).toContainText("Notes that were deleted.", {
    timeout: 90_000,
  });

  // Deleted and saved.
  await page.getByRole("button", { name: "More note actions" }).first().click();
  await page.getByRole("menuitem", { name: "Delete notes" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await saveButton(page).click();
  await page
    .getByRole("dialog", { name: "Save and delete 1 thing?", exact: true })
    .getByRole("button", { name: "Save and delete", exact: true })
    .click();
  await expect(saveState(page)).toContainText("Saved", { timeout: 60_000 });

  // The first two reads of the notes after Undo's restore fail: the page's
  // own refresh and the one Undo makes itself.
  let refused = 0;
  await page.route("**/notes/draft", async (route) => {
    if (route.request().method() === "GET" && refused < 2) {
      refused += 1;
      await route.abort();
      return;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Undo", exact: true }).click();

  // The restore happened, so Undo says so, and the notes are back.
  await expect(page.getByText(/Restored Notes/u).first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(notes).toContainText("Notes that were deleted.", {
    timeout: 60_000,
  });
});

test("text typed while Undo of deleted notes is reading them back is kept", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const lessonId = course.lessons[0]!.id;
  const made = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId,
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Notes that were deleted." }],
          },
        ],
      },
      publish: false,
    }),
  });
  if (!made.ok) throw new Error(`Lesson notes: ${await made.text()}`);
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}?part=notes`);
  const notes = page.getByRole("textbox", { name: "Lesson notes" });
  await expect(notes).toContainText("Notes that were deleted.", {
    timeout: 90_000,
  });

  // Deleted and saved.
  await page.getByRole("button", { name: "More note actions" }).first().click();
  await page.getByRole("menuitem", { name: "Delete notes" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await saveButton(page).click();
  await page
    .getByRole("dialog", { name: "Save and delete 1 thing?", exact: true })
    .getByRole("button", { name: "Save and delete", exact: true })
    .click();
  await expect(saveState(page)).toContainText("Saved", { timeout: 60_000 });

  // Reading the notes back after Undo is slow; text is typed meanwhile.
  await page.route("**/notes/draft", async (route) => {
    if (route.request().method() === "GET")
      await new Promise((resolve) => setTimeout(resolve, 4_000));
    await route.continue();
  });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await notes.click();
  await page.keyboard.type("Typed during the undo.");
  await expect(page.getByText(/Restored Notes/u).first()).toBeVisible({
    timeout: 60_000,
  });
  await page.waitForTimeout(1_000);

  // The typing is still there, and still waiting for Save.
  await expect(notes).toContainText("Typed during the undo.");
  await expect(saveButton(page)).toBeVisible();
});
