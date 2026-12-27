/**
 * The first edit of a published quiz copies it, and every question gets a new
 * identity. A change typed in a question just before that (here: a colleague
 * edits another question while this tab's save is stuck) is not lost and not
 * set aside as "deleted": after a reload it is offered back in the same
 * question's copy, and Keep and Save send it there.
 */
import type { Page } from "@playwright/test";

import {
  expect,
  openSecondBrowser,
  test,
  type TestCourse,
} from "./support/test";

const TITLE = "Links and lists";
const FIRST = "Which tag makes a link?";
const SECOND = "Which tag makes a list?";
const ADDED = " (typed before the copy)";
const QUESTION_SAVE = "**/quizzes/*/questions/*";

/** Staff open the lesson's Quiz part, then the question for editing. */
async function openQuestion(page: Page, course: TestCourse, prompt: string) {
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=quiz`,
  );
  await page.getByRole("button", { name: prompt }).click({ timeout: 60_000 });
  await expect(
    page.getByRole("textbox", { name: "Question prompt" }),
  ).toBeVisible();
}

test("a question typed before its quiz was copied comes back in the copy", async ({
  page,
  academy,
  browser,
}) => {
  // The editor is built on first use.
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.createQuiz(course, 1, {
    title: TITLE,
    questions: [
      {
        questionType: "single_choice",
        prompt: FIRST,
        points: 1,
        options: [
          { text: "a", isCorrect: true },
          { text: "ul", isCorrect: false },
        ],
      },
      {
        questionType: "single_choice",
        prompt: SECOND,
        points: 1,
        options: [
          { text: "a", isCorrect: false },
          { text: "ul", isCorrect: true },
        ],
      },
    ],
  });
  await academy.signInAsAdmin();

  // ------ staff type in question 1; this tab's connection holds the save
  // A held save is never answered: it dies with the page. (Removing the
  // route would let it through.)
  let holdSaves = true;
  await page.route(QUESTION_SAVE, async (route) => {
    if (route.request().method() !== "PATCH" || !holdSaves)
      await route.fallback();
  });
  await openQuestion(page, course, FIRST);
  const prompt = page.getByRole("textbox", { name: "Question prompt" });
  await prompt.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(ADDED);
  // Long enough for the typing to reach the disk.
  await page.waitForTimeout(1_500);

  // ---- meanwhile a colleague edits question 2: the quiz is copied for editing
  const colleague = await openSecondBrowser(
    browser,
    await academy.adminSession(),
  );
  await openQuestion(colleague.page, course, SECOND);
  const copied = colleague.page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      /\/quizzes\/[^/]+\/questions\/[^/]+$/u.test(response.url()) &&
      response.ok(),
  );
  await colleague.page
    .getByRole("textbox", { name: "Question prompt" })
    .click();
  await colleague.page.keyboard.insertText(" (edited by a colleague)");
  // On this page a change is sent by the one Save.
  await colleague.page
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await copied;
  await colleague.context.close();

  // -------- this tab reloads: the typing is back, in question 1 of the copy
  holdSaves = false;
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(
    page.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/was deleted/u)).toHaveCount(0);
  await expect(prompt).toContainText(ADDED.trim(), { timeout: 60_000 });

  // ------------------------------------ Keep sends it: it is saved there
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      /\/quizzes\/[^/]+\/questions\/[^/]+$/u.test(response.url()) &&
      response.ok(),
  );
  await page.getByRole("button", { name: "Keep", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await saved;
  await openQuestion(page, course, FIRST + ADDED);
  await expect(prompt).toContainText(ADDED.trim());
  await expect(page.getByText(/Restored your unsaved changes/u)).toHaveCount(0);
});
