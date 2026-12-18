/**
 * Changes to a published quiz reach learners: on the Edit lesson page staff
 * change a question of the lesson's published quiz, press Save at the top,
 * then "Publish changes", and a learner who has the course sees the new
 * question.
 */
import type { Page } from "@playwright/test";

import { expect, openLesson, openSecondBrowser, test } from "./support/test";

const QUIZ_TITLE = "Streams check";
const OLD_PROMPT = "What does a readable stream give you?";
const NEW_PROMPT = "What does a readable stream hand you, piece by piece?";

/** The header's Save: named "Save" whatever it counts. */
function saveButton(page: Page) {
  return page.getByRole("button", { name: "Save", exact: true });
}

test("Changes to a published quiz reach learners", async ({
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
        prompt: OLD_PROMPT,
        points: 1,
        options: [
          { text: "Data in chunks", isCorrect: true },
          { text: "The whole file at once", isCorrect: false },
        ],
      },
    ],
  });
  const learner = await academy.createLearner("quizchange");
  await academy.giveCourse(learner, course);
  await academy.signInAsAdmin();

  // ------------------------------- staff change the question and Save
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
  await page
    .getByRole("button", { name: OLD_PROMPT })
    .click({ timeout: 60_000 });
  const prompt = page.getByRole("textbox", { name: "Question prompt" });
  await prompt.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(NEW_PROMPT);
  await page.getByRole("button", { name: "Done editing question" }).click();
  await expect(page.getByRole("button", { name: NEW_PROMPT })).toBeVisible();
  await saveButton(page).click();
  await expect(page.getByRole("status", { name: "Save state" })).toContainText(
    "Saved",
    { timeout: 60_000 },
  );

  // -------------------------------------------------- Publish changes
  await page.getByRole("button", { name: "Publish changes" }).click();
  await expect(page.getByText("Unpublished changes")).toHaveCount(0, {
    timeout: 30_000,
  });

  // ---------------------------------- the learner sees the new question
  const { context, page: learnerPage } = await openSecondBrowser(
    browser,
    learner,
  );
  await openLesson(learnerPage, course, 2);
  await learnerPage
    .getByRole("button", { name: /^Quiz for lecture 2: /u })
    .click({ timeout: 60_000 });
  await expect(learnerPage).toHaveURL(/view=quiz/u);
  await expect(learnerPage.getByText(NEW_PROMPT)).toBeVisible({
    timeout: 60_000,
  });
  await expect(learnerPage.getByText(OLD_PROMPT)).toHaveCount(0);
  await context.close();
});

test("a prompt typed while the first change to a published quiz is saving is kept for the next Save", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.createQuiz(course, 2, {
    title: QUIZ_TITLE,
    questions: [
      {
        questionType: "single_choice",
        prompt: OLD_PROMPT,
        points: 1,
        options: [
          { text: "Data in chunks", isCorrect: true },
          { text: "The whole file at once", isCorrect: false },
        ],
      },
    ],
  });
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[1]!.id}?part=quiz`,
  );
  await page
    .getByRole("button", { name: OLD_PROMPT })
    .click({ timeout: 90_000 });
  const prompt = page.getByRole("textbox", { name: "Question prompt" });
  await prompt.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(NEW_PROMPT);

  // The save of the first change is slow; the prompt changes again meanwhile.
  await page.route("**/quizzes/*/questions/*", async (route) => {
    if (route.request().method() !== "GET")
      await new Promise((resolve) => setTimeout(resolve, 4_000));
    await route.continue();
  });
  await saveButton(page).click();
  const NEWEST = "What does a readable stream hand you, newest?";
  // Save closes the question; it is opened again while the save is running.
  await page
    .getByRole("button", { name: NEW_PROMPT })
    .click({ timeout: 30_000 });
  await prompt.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(NEWEST);
  await page.waitForTimeout(8_000);

  // The newest text is still waiting: Save has one change, and sends it.
  await expect(saveButton(page)).toContainText("Save · 1", { timeout: 30_000 });
  await saveButton(page).click();
  await expect(page.getByRole("status", { name: "Save state" })).toContainText(
    "Saved",
    { timeout: 60_000 },
  );
  await page.reload();
  await expect(page.getByRole("button", { name: NEWEST })).toBeVisible({
    timeout: 90_000,
  });
});
