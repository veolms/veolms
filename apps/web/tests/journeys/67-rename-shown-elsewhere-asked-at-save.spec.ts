/**
 * Renaming a quiz that notes show is asked at Save: on the Edit lesson page
 * staff rename the quiz and press Save, which asks "Save 1 rename?". Cancel
 * sends nothing (the name staff see in another browser is the old one), Save
 * sends it, and the header's Undo puts the old name back on the page.
 */
import type { Browser } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import { expect, openSecondBrowser, test } from "./support/test";
import type { TestCourse } from "./support/test";

const OLD_TITLE = "Streams in one question";
const NEW_TITLE = "Streams, one question renamed";
const PROMPT = "What does a readable stream give you?";

/** The quiz's name as the server has it, seen from a browser of its own. */
async function titleOnServer(
  browser: Browser,
  session: { session: { name: string; value: string } },
  course: TestCourse,
  expected: string,
) {
  const { context, page } = await openSecondBrowser(browser, session);
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[1]!.id}?part=quiz`,
  );
  const title = page.getByRole("textbox", { name: "Quiz title" });
  const quizButton = page
    .getByRole("button", {
      name: new RegExp(`${OLD_TITLE}|${NEW_TITLE}`, "u"),
    })
    .first();
  // With one quiz on the lesson it opens by itself; a picker shows otherwise.
  await expect(async () => {
    if (!(await title.isVisible())) await quizButton.click({ timeout: 2_000 });
    await expect(title).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
  await expect(title).toHaveValue(expected, { timeout: 60_000 });
  await context.close();
}

test("A rename shown elsewhere is asked at Save", async ({
  page,
  academy,
  browser,
}) => {
  // The editor is built on first use.
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  const lesson = course.lessons[1]!;
  const { quizId } = await academy.createQuiz(course, 2, {
    title: OLD_TITLE,
    questions: [
      {
        questionType: "single_choice",
        prompt: PROMPT,
        points: 1,
        options: [
          { text: "Data in chunks", isCorrect: true },
          { text: "The whole file at once", isCorrect: false },
        ],
      },
    ],
  });
  // The quiz is also in a saved note of the same lesson: the note shows its name.
  const madeNotes = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: lesson.id,
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Streams move data in chunks." }],
          },
          { type: "quiz", quizId },
        ],
      },
      publish: false,
    }),
  });
  if (!madeNotes.ok) throw new Error(`Lesson notes: ${await madeNotes.text()}`);

  const admin = await academy.adminSession();
  await academy.signInAs(admin);
  const saveButton = page.getByRole("button", { name: "Save", exact: true });
  const saveState = page.getByRole("status", { name: "Save state" });
  const title = page.getByRole("textbox", { name: "Quiz title" });

  // ------------------------------- rename the quiz, then Save: asked
  await page.goto(`/courses/${course.id}/edit/lessons/${lesson.id}?part=quiz`);
  // With one quiz on the lesson it opens by itself; a picker shows otherwise.
  const quizTitle = page.getByRole("textbox", { name: "Quiz title" });
  const quizButton = page
    .getByRole("button", { name: new RegExp(OLD_TITLE, "u") })
    .first();
  await expect(async () => {
    if (!(await quizTitle.isVisible()))
      await quizButton.click({ timeout: 2_000 });
    await expect(quizTitle).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
  await expect(title).toHaveValue(OLD_TITLE, { timeout: 60_000 });
  await title.fill(NEW_TITLE);
  await title.press("Enter");
  await expect(title).toHaveValue(NEW_TITLE);
  await expect(saveButton).toContainText("Save · 1");

  await saveButton.click();
  const askSave = page.getByRole("dialog", {
    name: "Save 1 rename?",
    exact: true,
  });
  await expect(askSave).toBeVisible();
  await expect(
    askSave.getByText(
      `'${OLD_TITLE}' becomes '${NEW_TITLE}'. It shows in 1 note.`,
      { exact: true },
    ),
  ).toBeVisible({ timeout: 30_000 });

  // ------------------------------- Cancel: nothing is sent
  await askSave.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(askSave).toBeHidden();
  await expect(title).toHaveValue(NEW_TITLE);
  await titleOnServer(browser, admin, course, OLD_TITLE);

  // ------------------------------- Save again and confirm: it is sent
  await saveButton.click();
  await expect(askSave).toBeVisible();
  await askSave.getByRole("button", { name: "Save", exact: true }).click();
  await expect(askSave).toBeHidden();
  await expect(saveState).toContainText("Saved", { timeout: 60_000 });
  await titleOnServer(browser, admin, course, NEW_TITLE);

  // ------------------------------- Undo puts the old name back
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(title).toHaveValue(OLD_TITLE, { timeout: 30_000 });
});
