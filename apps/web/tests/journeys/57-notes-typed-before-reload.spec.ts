/**
 * Notes typed in the last moments before the tab is hidden (switched away
 * from, or left by a reload) are kept on the computer and offered back,
 * though the editor had not read them yet.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import { storedDrafts } from "./support/kept-work";
import { expect, test } from "./support/test";

const TEXT = "Rinse the cup first.";
const NOTES = "notes.doc";
const STORED = { timeout: 20_000 };

function notes(page: Page) {
  return page.getByRole("textbox", { name: "Lesson notes" });
}

function saveStatus(page: Page, words: string) {
  return page.getByRole("status").filter({ hasText: new RegExp(`^${words}$`) });
}

test("notes typed just before the tab is hidden and the page reloaded come back", async ({
  page,
  academy,
}) => {
  // The editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const lessonId = course.lessons[0]!.id;
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=notes`,
  );
  await expect(notes(page)).toBeVisible({ timeout: 90_000 });

  // ----------- typed, then the tab hidden, inside the editor's own wait
  await notes(page).click();
  // The editor reads typing 300 ms after it (CAPTURE_MS in useKeptNotes.ts).
  // Here that wait never ends, as if the person left inside it: only the read
  // made as the tab is hidden can store the note.
  await page.evaluate(() => {
    const wait = window.setTimeout;
    window.setTimeout = ((
      handler: TimerHandler,
      ms?: number,
      ...args: unknown[]
    ) =>
      ms === 300 ? 0 : wait(handler, ms, ...args)) as typeof window.setTimeout;
  });
  await page.keyboard.insertText(TEXT);
  // The tab is hidden as switching to another one does (a real tab switch
  // cannot be made in a test browser, so the page is told it was).
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  // The reload waits for the note to be stored.
  await expect
    .poll(() => storedDrafts(page, lessonId, NOTES), STORED)
    .toContainEqual(expect.stringContaining(TEXT));
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();

  // ------------------------------------ the typing is offered back
  await expect(
    page.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible({ timeout: 90_000 });
  await expect(notes(page)).toContainText(TEXT);
  await expect(saveStatus(page, "Not saved")).toBeVisible();

  // ---------------------------------- Keep and Save make it permanent
  await page.getByRole("button", { name: "Keep", exact: true }).click();
  // The page's one Save (top bar) saves the notes too.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  // Saved: nothing is left in storage to be offered again.
  await expect
    .poll(() => storedDrafts(page, lessonId, NOTES), STORED)
    .toEqual([]);
  await page.reload();
  await expect(notes(page)).toContainText(TEXT, { timeout: 90_000 });
  await expect(page.getByText(/Restored your unsaved changes/u)).toHaveCount(0);
});

test("notes typed, then waiting to be deleted, still come back after a reload", async ({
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
            content: [{ type: "text", text: "Saved first line." }],
          },
        ],
      },
      publish: false,
    }),
  });
  if (!made.ok) throw new Error(`Lesson notes: ${await made.text()}`);
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}?part=notes`);
  await expect(notes(page)).toContainText("Saved first line.", {
    timeout: 90_000,
  });

  // Typed, and stored on this computer.
  await notes(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(TEXT);
  await expect
    .poll(() => storedDrafts(page, lessonId, NOTES), STORED)
    .toContainEqual(expect.stringContaining(TEXT));

  // The notes are chosen for deletion, and the page is reloaded before Save.
  await page.getByRole("button", { name: "More note actions" }).first().click();
  await page.getByRole("menuitem", { name: "Delete notes" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(notes(page)).not.toContainText(TEXT);
  await page.waitForTimeout(1_500);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();

  // The typing is offered back: the delete was never sent.
  await expect(
    page.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible({ timeout: 90_000 });
  await expect(notes(page)).toContainText(TEXT);
});
