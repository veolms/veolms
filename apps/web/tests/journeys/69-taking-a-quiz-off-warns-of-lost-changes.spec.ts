/**
 * Taking a quiz off a lesson drops what was changed on the quiz and not yet
 * saved. The question says so before it happens, and Cancel changes nothing.
 */
import { expect, test } from "./support/test";

const QUIZ_TITLE = "Streams in one question";
const NEW_TITLE = "Streams, renamed before it left";
const PROMPT = "What does a readable stream give you?";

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
