/**
 * A learner fails a quiz and tries it again. The result says how much more
 * is needed to pass. "Try again" opens the quiz with the last answers already
 * picked, marks the one that was wrong ("Wrong last time", "Your last
 * answer"), and calls a changed pick "Your new answer". Passing on the second
 * try says "You passed" and how many marks this try gained. Opening the quiz
 * again captions the score line "Best try".
 */
import type { Page } from "@playwright/test";

import { expect, lessonInList, openLesson, test } from "./support/test";

/** Opens a lesson's quiz the way a learner does: its Quiz button on the card. */
async function openQuizFromMenu(page: Page, lessonNumber: number) {
  await lessonInList(page, lessonNumber).hover();
  await page
    .getByRole("button", {
      name: new RegExp(`^Quiz for lecture ${lessonNumber}: `, "u"),
    })
    .click();
}

test("a learner tries a quiz again with their answers kept", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("tryagain");
  await academy.giveCourse(learner, course);
  await academy.createQuiz(course, 2, {
    maxAttempts: 2,
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which runs first after the current code?",
        points: 1,
        options: [
          { text: "A Promise.then() callback", isCorrect: true },
          { text: "A setTimeout(fn, 0) callback", isCorrect: false },
          { text: "An fs.readFile() callback", isCorrect: false },
        ],
      },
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

  // Options on a retry also carry "Your last answer" / "Your new answer" in
  // their names, so `option` finds a radio by a regex on its name. The radio
  // itself is hidden, so `pick` clicks the answer's exact visible text.
  const option = (name: RegExp) => page.getByRole("radio", { name });
  const pick = (text: string) => page.getByText(text, { exact: true }).click();
  const next = () =>
    page.getByRole("button", { name: "Next", exact: true }).click();
  const submit = async () => {
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Submit your answers?" })
      .getByRole("button", { name: "Submit quiz" })
      .click();
  };

  await openLesson(page, course, 2);
  await openQuizFromMenu(page, 2);

  // Try 1: question 1 wrong, question 2 right (1 of 2 is 50 %, 70 % passes).
  await pick("A setTimeout(fn, 0) callback");
  await next();
  await pick("const");
  await submit();
  await expect(
    page.getByRole("heading", { name: "You need 20% more to pass" }),
  ).toBeVisible();

  // Try 2: the old answers are in, and the wrong one is marked.
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByText("Wrong last time", { exact: true }),
  ).toBeVisible();
  await expect(option(/setTimeout/)).toBeChecked();
  await expect(
    page.getByText("Your last answer", { exact: true }),
  ).toBeVisible();
  await pick("A Promise.then() callback");
  await expect(
    page.getByText("Your new answer", { exact: true }),
  ).toBeVisible();
  await next();
  await expect(option(/const/)).toBeChecked();
  await submit();

  await expect(page.getByRole("heading", { name: "You passed" })).toBeVisible();
  await expect(page.getByText("+1 this try")).toBeVisible();

  // Opening the quiz again shows where the learner stands: the score line
  // is captioned as their best try.
  await page.goto(`/learn/${course.slug}/lecture-2?view=quiz`);
  // The quiz panel loads its assignment after the page render, so wait for
  // the summary instead of assuming it is already in the DOM.
  await expect(
    page
      .getByText("Quiz passed", { exact: true })
      .or(page.getByText("Quiz attempted", { exact: true })),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Quiz passed", { exact: true })).toBeVisible();
  await expect(page.getByText("Best try", { exact: true })).toBeVisible();
});
