/**
 * The question before deleting a quiz says what it is in: on the Edit lesson
 * page, "Delete this quiz?" lists the notes and lessons that hold the quiz
 * and the learners who answered it. Cancel leaves the quiz where it is.
 */
import { CONTROL_URL } from "./support/ports";
import { expect, openLesson, openSecondBrowser, test } from "./support/test";

const QUIZ_TITLE = "Streams in one question";
const PROMPT = "What does a readable stream give you?";
const RIGHT_OPTION = "Data in chunks";

test("Deleting a quiz says what it is in", async ({
  page,
  academy,
  browser,
}) => {
  // The editor is built on first use.
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  const lesson = course.lessons[1]!;
  const { quizId } = await academy.createQuiz(course, 2, {
    title: QUIZ_TITLE,
    questions: [
      {
        questionType: "single_choice",
        prompt: PROMPT,
        points: 1,
        options: [
          { text: RIGHT_OPTION, isCorrect: true },
          { text: "The whole file at once", isCorrect: false },
        ],
      },
    ],
  });

  // The quiz is also in a saved note of the same lesson.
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

  // ------------------------------- a learner answers the quiz
  const learner = await academy.createLearner("usesquiz");
  await academy.giveCourse(learner, course);
  const { context, page: learnerPage } = await openSecondBrowser(
    browser,
    learner,
  );
  await openLesson(learnerPage, course, 2);
  await learnerPage
    .getByRole("button", { name: /^Quiz for lecture 2: /u })
    .click({ timeout: 90_000 });
  await expect(learnerPage.getByText(PROMPT)).toBeVisible({ timeout: 60_000 });
  await learnerPage.getByText(RIGHT_OPTION, { exact: true }).click();
  await learnerPage
    .getByRole("button", { name: "Submit", exact: true })
    .click();
  await learnerPage
    .getByRole("dialog", { name: "Submit your answers?" })
    .getByRole("button", { name: "Submit quiz" })
    .click();
  await expect(
    learnerPage.getByRole("heading", { name: "Answer review" }),
  ).toBeVisible({ timeout: 60_000 });
  await context.close();

  // ------------------------------- staff delete the quiz: the question
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/lessons/${lesson.id}?part=quiz`);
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
  await page.getByRole("button", { name: "Delete quiz", exact: true }).click();

  const askDelete = page.getByRole("dialog", {
    name: "Delete this quiz?",
    exact: true,
  });
  await expect(askDelete).toBeVisible();
  await expect(askDelete.getByText(QUIZ_TITLE, { exact: true })).toBeVisible();
  // What the quiz is in, and who answered it.
  await expect(
    askDelete.getByText("It is in 1 note and 1 lesson.", { exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    askDelete.getByText("1 learner has answered it.", { exact: true }),
  ).toBeVisible();

  // Cancel: the quiz stays.
  await askDelete.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(askDelete).toBeHidden();
  await expect(page.getByRole("button", { name: PROMPT })).toBeVisible();
});
