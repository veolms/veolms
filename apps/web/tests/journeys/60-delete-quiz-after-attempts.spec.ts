/**
 * Staff delete a quiz a learner has already taken. The quiz builder warns
 * with how many learners took it, the delete goes through on confirming, and
 * the learner's lesson no longer has the quiz.
 */
import {
  expect,
  lessonInList,
  openLesson,
  openSecondBrowser,
  test,
} from "./support/test";

test("staff delete a quiz a learner has taken, and the learner's lesson loses it", async ({
  page,
  academy,
  browser,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("quizdeleted");
  await academy.giveCourse(learner, course);
  const { quizId } = await academy.createQuiz(course, 2, {
    title: "Taken quiz",
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which keyword declares a constant?",
        points: 1,
        options: [
          { text: "var", isCorrect: false },
          { text: "const", isCorrect: true },
        ],
      },
    ],
  });
  const quizButton = () =>
    page.getByRole("button", { name: /^Quiz for lecture 2: / });

  // The learner takes the quiz.
  await openLesson(page, course, 2);
  await lessonInList(page, 2).hover();
  await quizButton().click();
  await page.getByText("const", { exact: true }).click();
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Submit your answers?" })
    .getByRole("button", { name: "Submit quiz" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Answer review" }),
  ).toBeVisible();

  // Staff open the quiz and press Delete quiz: the warning counts the learner.
  const staff = await openSecondBrowser(browser, await academy.adminSession());
  await staff.page.goto(`/quizzes/${quizId}?tab=edit`);
  await staff.page
    .getByRole("button", { name: "Delete quiz" })
    .click({ timeout: 90_000 });
  const confirm = staff.page.getByRole("dialog", {
    name: "Delete this Quiz?",
  });
  await expect(confirm).toContainText(
    "1 learner has taken this quiz. Deleting it removes it for them too. Lessons they finished stay finished.",
  );
  await confirm.getByRole("button", { name: "Yes, Delete Quiz" }).click();
  await expect(confirm).toBeHidden({ timeout: 30_000 });
  await staff.context.close();

  // The learner opens the lesson again: no quiz on it.
  await openLesson(page, course, 2);
  await lessonInList(page, 2).hover();
  await expect(lessonInList(page, 2)).toBeVisible();
  await expect(quizButton()).toHaveCount(0);
});
