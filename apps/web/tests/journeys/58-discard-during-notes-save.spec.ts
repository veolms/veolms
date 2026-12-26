/**
 * Discard, Save and leaving around notes that were put back after a reload.
 * On the one-Save page, Save answers the offer (it keeps the put-back words),
 * so Discard cannot be pressed while the notes Save is on its way. What stays
 * true: a Save that is on its way stores the words it sent and they are not
 * lost; leaving meanwhile loses nothing either; and words that were discarded
 * never come back, not even after a Save.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { storedDrafts } from "./support/kept-work";
import { CONTROL_URL } from "./support/ports";
import { expect, test, type Academy, type TestCourse } from "./support/test";

const SAVED = "Steep for three minutes.";
const ADDED = " Then add the milk.";
const AFTER = " Then add the sugar.";
const NOTES = "notes.doc";
const STORED = { timeout: 20_000 };

/** The lesson's notes as saved before, a draft not yet published. */
async function writeNotes(course: TestCourse, text = SAVED) {
  const response = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
      doc: {
        schemaVersion: 1,
        blocks: [{ type: "paragraph", content: [{ type: "text", text }] }],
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

// The page's one Save (top bar) saves the notes too.
function notesSave(page: Page) {
  return page.getByRole("button", { name: "Save", exact: true });
}

/** Notes with a sentence added and the page reloaded: the sentence is offered back. */
async function notesRestored(page: Page, academy: Academy) {
  const course = await academy.createCourse();
  const lessonId = course.lessons[0]!.id;
  await writeNotes(course);
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}?part=notes`);
  await expect(notes(page).getByText(SAVED)).toBeVisible({ timeout: 90_000 });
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
  return { course, lessonId };
}

/** The notes Save is held on its way until `release` is called. */
async function holdNotesSave(page: Page) {
  let release!: () => void;
  const mayAnswer = new Promise<void>((resolve) => (release = resolve));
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
  return { started, release };
}

test("a Save on its way keeps the put-back words, and Discard is gone", async ({
  page,
  academy,
}) => {
  // The editor is built on first use.
  test.setTimeout(240_000);
  const { lessonId } = await notesRestored(page, academy);

  const held = await holdNotesSave(page);
  await notesSave(page).click();
  await held.started;
  // Save answered the offer: there is nothing left to discard.
  await expect(
    page.getByRole("button", { name: "Discard", exact: true }),
  ).toHaveCount(0);
  await expect(notes(page)).toContainText(ADDED.trim());

  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith("/notes/draft"),
  );
  held.release();
  await answered;
  await page.unroute("**/notes/draft");
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  await expect
    .poll(() => storedDrafts(page, lessonId, NOTES), STORED)
    .toEqual([]);
  await page.reload();
  await expect(notes(page).getByText(ADDED.trim())).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.getByText(/Restored your unsaved changes/u)).toHaveCount(0);
});

test("leaving while the notes Save is on its way loses nothing", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const { course, lessonId } = await notesRestored(page, academy);

  const held = await holdNotesSave(page);
  await notesSave(page).click();
  await held.started;
  await page.getByRole("link", { name: /^Back to/u }).click();
  // Moving away while the Save is on its way asks first.
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page).not.toHaveURL(/part=notes/u);
  // A Save that is held is never answered: it dies with the page. The words
  // are still kept on this computer, so they come back when the page opens.
  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}?part=notes`);
  await expect(notes(page)).toContainText(ADDED.trim(), { timeout: 90_000 });
});

test("Discarded words never come back, not even after a Save", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const { lessonId } = await notesRestored(page, academy);

  await page.getByRole("button", { name: "Discard", exact: true }).click();
  // It asks first: the kept words can't be brought back.
  await page
    .getByRole("dialog", { name: "Discard your unsaved changes?" })
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(notes(page)).not.toContainText(ADDED.trim());
  await expect(notes(page)).toContainText(SAVED);

  // A new sentence after Discard is saved by Save; the discarded words stay
  // gone, and the new sentence is still there after a reload.
  await notes(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(AFTER);
  await notesSave(page).click();
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  await expect
    .poll(() => storedDrafts(page, lessonId, NOTES), STORED)
    .toEqual([]);
  await page.reload();
  await expect(notes(page).getByText(SAVED)).toBeVisible({ timeout: 90_000 });
  await expect(notes(page)).toContainText(AFTER.trim());
  await expect(notes(page)).not.toContainText(ADDED.trim());
  await expect(page.getByText(/Restored your unsaved changes/u)).toHaveCount(0);
});

test("Keep theirs discards the changes it was asked about, not one that shows up meanwhile", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const { course, lessonId } = await notesRestored(page, academy);
  await page.getByRole("button", { name: "Keep", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Lesson parts" })
    .getByRole("button", { name: /^Description/u })
    .click();
  await page.getByRole("textbox", { name: "Lesson Description" }).click();
  await page.keyboard.type("My words.");
  await expect
    .poll(() => storedDrafts(page, lessonId, "lesson.description"), STORED)
    .toEqual([expect.stringContaining("My words.")]);

  // Someone else saves both meanwhile.
  const url = `${API}/courses/${course.id}/lessons/${lessonId}`;
  const theirs = await page.request.patch(url, {
    data: { description: "Their words." },
  });
  expect(theirs.ok(), await theirs.text()).toBe(true);
  await writeNotes(course, "Their note.");

  // Opened again: the notes are slow to load, so only the description is asked.
  let answerNotes!: () => void;
  const mayAnswer = new Promise<void>((resolve) => (answerNotes = resolve));
  await page.route("**/notes/draft", async (route) => {
    await mayAnswer;
    await route.continue();
  });
  page.once("dialog", (dialog) => void dialog.accept());
  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}?part=notes`);
  const notice = page.getByText(/^Someone saved this lesson after/u);
  await expect(notice).toBeVisible({ timeout: 90_000 });
  const clash = page.getByRole("status").filter({ has: notice });
  await clash.getByText("What changed").click();
  const listed = clash.locator("details li");
  await expect(listed).toHaveText(["Description"]);
  await page.getByRole("button", { name: "Keep theirs" }).click();
  const question = page.getByRole("dialog", {
    name: "Discard your unsaved changes?",
  });
  await expect(question).toBeVisible();
  answerNotes();
  await expect(listed).toHaveText(["Description", "Notes"]);
  await question.getByRole("button", { name: "Discard", exact: true }).click();

  await expect
    .poll(() => storedDrafts(page, lessonId, "lesson.description"), STORED)
    .toEqual([]);
  await expect(listed).toHaveText(["Notes"]);
  expect(await storedDrafts(page, lessonId, NOTES)).toEqual([
    expect.stringContaining(ADDED.trim()),
  ]);
});
