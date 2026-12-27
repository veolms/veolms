/**
 * Deleting on the Edit lesson page is asked twice: once at the click
 * ("Delete this quiz?"), and again at Save, which lists what goes ("Save and
 * delete 1 thing?"). Until Save the quiz only waits to go; after it, the
 * header's Undo brings it back ("Restored Quiz '...'"), and a learner who
 * has the course finds the quiz on the lesson again.
 */
import type { Page } from "@playwright/test";

import {
  expect,
  openLesson,
  openSecondBrowser,
  test,
  type TestCourse,
} from "./support/test";

const QUIZ_TITLE = "Streams in one question";
const PROMPT = "What does a readable stream give you?";

/** The header's Save: named "Save" whatever it counts. */
function saveButton(page: Page) {
  return page.getByRole("button", { name: "Save", exact: true });
}

/** Staff open lesson 2's Quiz part and its quiz. */
async function openQuiz(page: Page, course: TestCourse) {
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[1]!.id}?part=quiz`,
  );
  // With one quiz on the lesson it opens by itself; a picker shows otherwise.
  const quizTitle = page.getByRole("textbox", { name: "Quiz title" });
  const quizButton = page
    .getByRole("button", { name: new RegExp(QUIZ_TITLE, "u") })
    .first();
  await expect(async () => {
    if (!(await quizTitle.isVisible()))
      await quizButton.click({ timeout: 2_000 });
    await expect(quizTitle).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: PROMPT })).toBeVisible({
    timeout: 60_000,
  });
}

test("deleting a quiz asks twice and Undo brings it back for the learner", async ({
  page,
  academy,
  browser,
}) => {
  // The editor is built on first use.
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.createQuiz(course, 2, {
    title: QUIZ_TITLE,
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
  const learner = await academy.createLearner("undoquiz");
  await academy.giveCourse(learner, course);
  await academy.signInAsAdmin();

  // ------------------------------------- asked once, at the click
  await openQuiz(page, course);
  await page.getByRole("button", { name: "Delete quiz", exact: true }).click();
  const askDelete = page.getByRole("dialog", {
    name: "Delete this quiz?",
    exact: true,
  });
  await expect(askDelete).toBeVisible();
  await askDelete.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(askDelete).toBeHidden();

  // Gone from the page, and waiting for Save.
  await expect(page.getByRole("button", { name: PROMPT })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Delete quiz", exact: true }),
  ).toHaveCount(0);
  await expect(saveButton(page)).toContainText("Save · 1");

  // ------------------------------------- asked again, at Save
  await saveButton(page).click();
  const askSave = page.getByRole("dialog", {
    name: "Save and delete 1 thing?",
    exact: true,
  });
  await expect(askSave).toBeVisible();
  await expect(askSave.getByText(`Quiz '${QUIZ_TITLE}'`)).toBeVisible();
  await askSave
    .getByRole("button", { name: "Save and delete", exact: true })
    .click();
  await expect(askSave).toBeHidden();
  await expect(page.getByRole("status", { name: "Save state" })).toContainText(
    "Saved",
    { timeout: 60_000 },
  );

  // ------------------------------------- Undo brings it back
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.getByText(`Restored Quiz '${QUIZ_TITLE}'`).first(),
  ).toBeVisible({
    timeout: 60_000,
  });
  await page.waitForLoadState("networkidle");

  // ------------------------------- the learner finds the quiz again
  const { context, page: learnerPage } = await openSecondBrowser(
    browser,
    learner,
  );
  await openLesson(learnerPage, course, 2);
  await learnerPage
    .getByRole("button", { name: /^Quiz for lecture 2: /u })
    .click({ timeout: 60_000 });
  await expect(learnerPage).toHaveURL(/view=quiz/u);
  await expect(learnerPage.getByText(PROMPT)).toBeVisible({ timeout: 60_000 });
  await context.close();
});
