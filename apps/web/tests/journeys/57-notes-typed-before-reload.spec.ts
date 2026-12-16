/**
 * Notes typed in the last moments before the tab is hidden (switched away
 * from, or left by a reload) are kept on the computer and offered back,
 * though the editor had not read them yet.
 */
import type { Page } from "@playwright/test";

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
  await page
    .getByRole("complementary", { name: "This note" })
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  // Saved: nothing is left in storage to be offered again.
  await expect
    .poll(() => storedDrafts(page, lessonId, NOTES), STORED)
    .toEqual([]);
  await page.reload();
  await expect(notes(page)).toContainText(TEXT, { timeout: 90_000 });
  await expect(page.getByText(/Restored your unsaved changes/u)).toHaveCount(0);
});
