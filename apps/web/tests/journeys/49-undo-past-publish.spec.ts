/**
 * Publishing a note does not stop older undo: on the Edit lesson page staff
 * type a lesson description and Save, type a line in the lesson's note and
 * publish it, and the header's Undo still takes the description back.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import { expect, test } from "./support/test";

const TEXT = "Read the stream docs first.";

/** The header's Save: named "Save" whatever it counts. */
function saveButton(page: Page) {
  return page.getByRole("button", { name: "Save", exact: true });
}

function saveStatus(page: Page, words: string) {
  return page.getByRole("status").filter({ hasText: new RegExp(`^${words}$`) });
}

test("Publishing a note does not stop older undo", async ({
  page,
  academy,
}) => {
  // The editor and the notes editor are built on first use.
  test.setTimeout(300_000);
  const course = await academy.createCourse({
    lessons: [{ title: "Streams", preview: true }],
  });
  const lessonId = course.lessons[0]!.id;
  // The lesson's notes, saved and not yet published.
  const notes = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId,
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Streams move data in chunks." }],
          },
        ],
      },
      publish: false,
    }),
  });
  if (!notes.ok) throw new Error(`Lesson notes: ${await notes.text()}`);
  await academy.signInAsAdmin();
  const parts = page.getByRole("navigation", { name: "Lesson parts" });

  // ------------------------------------ a description, typed and saved
  await page.goto(
    `/courses/${course.id}/edit/lessons/${lessonId}?part=description`,
  );
  const description = page.getByRole("textbox", { name: "Lesson Description" });
  await expect(description).toBeVisible({ timeout: 90_000 });
  await description.click();
  await page.keyboard.type(TEXT);
  await expect(description).toContainText(TEXT);
  await saveButton(page).click();
  await expect(page.getByRole("status", { name: "Save state" })).toContainText(
    "Saved",
    { timeout: 60_000 },
  );

  // ------------------------------------------------ the note, published
  await parts.getByRole("button", { name: /^Notes/u }).click();
  await expect(page.getByRole("textbox", { name: "Lesson notes" })).toBeVisible(
    { timeout: 90_000 },
  );
  // A line typed into the note itself, so the newest thing done on the page
  // is the note's own change, which Publish then ends.
  const noteEditor = page.getByRole("textbox", { name: "Lesson notes" });
  await noteEditor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Chunks are small.");
  await expect(noteEditor).toContainText("Chunks are small.");
  await page
    .getByRole("complementary", { name: "This note" })
    .getByRole("button", { name: "Publish note", exact: true })
    .click();
  await expect(saveStatus(page, "Published")).toBeVisible({ timeout: 60_000 });

  // ----------------------------- Undo: the description goes back
  await parts.getByRole("button", { name: /^Description/u }).click();
  await expect(description).toContainText(TEXT, { timeout: 30_000 });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(description).not.toContainText(TEXT);
});
