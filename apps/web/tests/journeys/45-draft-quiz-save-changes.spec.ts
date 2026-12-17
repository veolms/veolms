/**
 * A quiz hidden from learners (a draft) stays hidden when staff change a
 * question and press "Save changes". Reloaded, it still says "Draft,
 * learners cannot see it" and offers "Show to learners"; a learner who has
 * the course finds no quiz on the lesson.
 */
import {
  expect,
  expectVideoToPlay,
  lessonInList,
  openLesson,
  test,
} from "./support/test";

const PROMPT = "Which keyword declares a constant?";

test("saving changes to a draft quiz keeps it hidden from learners", async ({
  page,
  academy,
}) => {
  // The Edit lesson page and the player are each built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await academy.createQuiz(course, 1, {
    questions: [
      {
        questionType: "single_choice",
        prompt: PROMPT,
        points: 1,
        options: [
          { text: "var", isCorrect: false },
          { text: "const", isCorrect: true },
        ],
      },
    ],
  });
  await academy.signInAsAdmin();

  // Staff hide the quiz again: a draft attached to the lesson.
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=quiz`,
  );
  await page
    .getByRole("button", { name: /^Quiz visibility/u })
    .click({ timeout: 90_000 });
  await page.getByRole("option", { name: /^Draft \(Hidden\)/u }).click();
  await expect(page.getByText("Draft, learners cannot see it")).toBeVisible({
    timeout: 30_000,
  });

  // They change a question and save.
  await page.getByRole("button", { name: PROMPT }).click();
  await page.getByRole("radio", { name: "Mark option 1 as correct" }).click();
  await page.getByRole("button", { name: "Done editing question" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Unpublished changes")).toHaveCount(0, {
    timeout: 30_000,
  });

  // Reloaded, it is still a draft, and can be shown on purpose.
  await page.reload();
  await expect(page.getByText("Draft, learners cannot see it")).toBeVisible({
    timeout: 90_000,
  });
  await expect(
    page.getByRole("button", { name: "Show to learners" }),
  ).toBeVisible();

  // A learner who has the course finds no quiz on the lesson.
  const learner = await academy.signedInLearner("hiddenquiz");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  // The lesson has loaded before we look for what is missing.
  await expectVideoToPlay(page);
  await lessonInList(page, 1).hover();
  await expect(
    page.getByRole("button", { name: /^Quiz for lecture 1: /u }),
  ).toHaveCount(0);
});
