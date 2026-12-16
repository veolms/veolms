/**
 * Discard pressed while the notes' Save is still on its way. The notes then
 * show the older text again, and when the Save answers they say "Not saved":
 * what the editor shows is not what that Save stored. The discarded words
 * are not shown again, and Save puts the older notes right.
 */
import type { Page } from "@playwright/test";

import { storedDrafts } from "./support/kept-work";
import { CONTROL_URL } from "./support/ports";
import { expect, test, type TestCourse } from "./support/test";

const SAVED = "Steep for three minutes.";
const ADDED = " Then add the milk.";
const NOTES = "notes.doc";
const STORED = { timeout: 20_000 };

/** The lesson's notes as saved before, a draft not yet published. */
async function writeNotes(course: TestCourse) {
  const response = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
      doc: {
        schemaVersion: 1,
        blocks: [
          { type: "paragraph", content: [{ type: "text", text: SAVED }] },
        ],
      },
      publish: false,
    }),
  });
  if (!response.ok) throw new Error(`Lesson notes: ${await response.text()}`);
}

function notes(page: Page) {
  return page.getByRole("textbox", { name: "Lesson notes" });
}

function saveStatus(page: Page, words: string) {
  return page.getByRole("status").filter({ hasText: new RegExp(`^${words}$`) });
}

function notesSave(page: Page) {
  return page
    .getByRole("complementary", { name: "This note" })
    .getByRole("button", { name: "Save", exact: true });
}

test("Discard while the notes Save is on its way leaves them Not saved", async ({
  page,
  academy,
}) => {
  // The editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const lessonId = course.lessons[0]!.id;
  await writeNotes(course);
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=notes`,
  );
  await expect(notes(page).getByText(SAVED)).toBeVisible({ timeout: 90_000 });

  // ------------ a sentence added, and the page reloaded before any save
  await notes(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(ADDED);
  // Only the stored note lets the reload keep it.
  await expect
    .poll(() => storedDrafts(page, lessonId, NOTES), STORED)
    .toContainEqual(expect.stringContaining(ADDED.trim()));
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(
    page.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible({ timeout: 90_000 });
  await expect(notes(page)).toContainText(ADDED.trim());

  // ---- Save goes out and is held on its way; Discard is pressed meanwhile
  let sendSave!: () => void;
  const mayAnswer = new Promise<void>((resolve) => (sendSave = resolve));
  let saveStarted!: () => void;
  const started = new Promise<void>((resolve) => (saveStarted = resolve));
  await page.route("**/notes/draft", async (route) => {
    if (route.request().method() !== "PUT") {
      await route.continue();
      return;
    }
    saveStarted();
    await mayAnswer;
    await route.continue();
  });
  await notesSave(page).click();
  await started;
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(notes(page)).not.toContainText(ADDED.trim());
  await expect(notes(page)).toContainText(SAVED);

  // ----------- the Save answers: the older notes on screen are Not saved
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith("/notes/draft"),
  );
  sendSave();
  await answered;
  await expect(saveStatus(page, "Not saved")).toBeVisible();
  await expect(notes(page)).not.toContainText(ADDED.trim());
  await page.unroute("**/notes/draft");

  // ------------------- Save puts the older notes right, and they stay so
  await notesSave(page).click();
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  // Saved: nothing is left in storage to be offered again.
  await expect
    .poll(() => storedDrafts(page, lessonId, NOTES), STORED)
    .toEqual([]);
  await page.reload();
  await expect(notes(page).getByText(SAVED)).toBeVisible({ timeout: 90_000 });
  await expect(notes(page)).not.toContainText(ADDED.trim());
  await expect(page.getByText(/Restored your unsaved changes/u)).toHaveCount(0);
});
