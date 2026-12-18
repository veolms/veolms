/**
 * The Quiz part of a lesson, at its edges.
 *
 * A lesson with no quiz yet: the first thing an author does is press a
 * question type under "Add a question". The quiz is made by that first touch,
 * and the question must survive it: it stays on the page and the quiz counts it.
 *
 * Taking a quiz off a lesson drops what was changed on the quiz and not yet
 * saved. The question says so before it happens, and Cancel changes nothing.
 */
import { expect, test } from "./support/test";

const QUIZ_TITLE = "Streams in one question";
const NEW_TITLE = "Streams, renamed before it left";
const PROMPT = "What does a readable stream give you?";

test("the first question added to a lesson with no quiz is kept", async ({
  page,
  academy,
}) => {
  // The editor is built on first use.
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const quizUrl = `/courses/${course.id}/edit/lessons/${course.lessons[1]!.id}?part=quiz`;
  await page.goto(quizUrl);

  const addChoice = page.getByRole("button", {
    name: "Single choice",
    exact: true,
  });
  await expect(addChoice).toBeVisible({ timeout: 90_000 });
  await addChoice.click();

  const prompt = page.getByRole("textbox", { name: "Question prompt" });
  await expect(prompt).toBeVisible({ timeout: 60_000 });
  // The quiz is made a moment later; the question must not go with it.
  await page.waitForTimeout(4_000);
  await expect(prompt).toBeVisible();

  // The quiz is made and the question is on it: the header counts it.
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("1 question", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
});

test("taking a quiz off a lesson warns that unsaved changes to it are lost", async ({
  page,
  academy,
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
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[1]!.id}?part=quiz`,
  );
  const quizTitle = page.getByRole("textbox", { name: "Quiz title" });
  await expect(async () => {
    if (!(await quizTitle.isVisible()))
      await page
        .getByRole("button", { name: new RegExp(QUIZ_TITLE, "u") })
        .first()
        .click({ timeout: 2_000 });
    await expect(quizTitle).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: PROMPT })).toBeVisible({
    timeout: 60_000,
  });

  await quizTitle.fill(NEW_TITLE);
  await page
    .getByRole("button", { name: "Take quiz off this lesson", exact: true })
    .click();
  // The quiz keeps its old title: the question says the change goes.
  const ask = page.getByRole("dialog").last();
  await expect(
    ask.getByText("Unsaved changes to this quiz will be lost."),
  ).toBeVisible();
  await ask.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(ask).toBeHidden();
  // Cancel keeps the quiz on the lesson and the new title in the box.
  await expect(quizTitle).toHaveValue(NEW_TITLE);
});
