/**
 * A learner answers a lesson's quiz from the keyboard, with the settings a
 * new learner has ("Switch number shortcuts" on). On the video the number
 * keys seek it. While the quiz is open they pick an answer, and neither the
 * video hidden behind the quiz nor the sidebar takes them. The written
 * answer's meter counts towards its minimum, and the review puts the missed
 * "Must know" answer with the most stars first. Once the quiz is over, a number key
 * moves through the sidebar again.
 */
import type { Page } from "@playwright/test";

import {
  expect,
  expectVideoToPlay,
  lessonInList,
  openLesson,
  pauseVideo,
  test,
  videoPosition,
} from "./support/test";

/** Opens a lesson's quiz the way a learner does: More, then Quiz. */
async function openQuizFromMenu(page: Page, lessonNumber: number) {
  await lessonInList(page, lessonNumber).hover();
  await page
    .getByRole("button", {
      name: new RegExp(`^More for Lesson ${lessonNumber}$`, "u"),
    })
    .click();
  await page.getByRole("menuitem", { name: "Quiz" }).click();
}

test("a learner answers a quiz with the keyboard", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("quizkeys");
  await academy.giveCourse(learner, course);
  await academy.createQuiz(course, 2, {
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which keyword declares a constant?",
        points: 1,
        importance: 2,
        category: "important",
        options: [
          { text: "var", isCorrect: false },
          { text: "const", isCorrect: true },
          { text: "let", isCorrect: false },
        ],
      },
      {
        questionType: "single_choice",
        prompt: "What does typeof null return?",
        points: 1,
        importance: 5,
        category: "core",
        options: [
          { text: '"object"', isCorrect: true },
          { text: '"null"', isCorrect: false },
          { text: '"undefined"', isCorrect: false },
        ],
      },
      {
        questionType: "short_answer",
        prompt: "Explain hoisting in your own words.",
        points: 1,
        importance: 3,
        category: "optional",
        answerLimits: { minLength: 60, maxLength: 1000 },
        options: [],
      },
    ],
  });

  const onTheLesson = new RegExp(`/learn/${course.slug}/lecture-2(\\?|$)`, "u");
  // The heading, not the progress rail's spoken summary ("Question 1 of 3,
  // 0 answered"), which holds the same words.
  const questionHeading = (number: number) =>
    page.getByRole("heading", { name: `Question ${number} of 3` });
  const option = (name: string) =>
    page.getByRole("radio", { name, exact: true });

  // With the quiz closed, the video holds the number keys: 5 is half way.
  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  await pauseVideo(page);
  await page.keyboard.press("5");
  await expect
    .poll(() => videoPosition(page), {
      message: "the video seeks to 6 seconds (±0.5 s)",
    })
    .toBeCloseTo(6, 0);
  await expect(page).toHaveURL(onTheLesson);

  await openQuizFromMenu(page, 2);
  await expect(questionHeading(1)).toBeVisible();
  // The focus moves from the lesson list into the quiz, so Enter moves on
  // instead of clicking the list's button again.
  await expect(questionHeading(1)).toBeFocused();
  const before = await videoPosition(page);

  // 2 picks the second option. The sidebar keeps its page, and the video
  // behind the quiz does not jump to 20 %.
  await page.keyboard.press("2");
  await expect(option("const")).toBeChecked();
  await expect(page).toHaveURL(onTheLesson);
  expect(await videoPosition(page)).toBeCloseTo(before, 0);
  // A letter picks too: c is the third option.
  await page.keyboard.press("c");
  await expect(option("let")).toBeChecked();

  // The same once an option was clicked and has the focus.
  await page.getByText("var", { exact: true }).click();
  await expect(option("var")).toBeChecked();
  await page.keyboard.press("2");
  await expect(option("const")).toBeChecked();

  await page.keyboard.press("Enter");
  await expect(questionHeading(2)).toBeVisible();
  // The clicked option left with its question; the new heading has the
  // focus, not the top of the page.
  await expect(questionHeading(2)).toBeFocused();
  await page.keyboard.press("2");
  await expect(option('"null"')).toBeChecked();
  await page.keyboard.press("ArrowLeft");
  await expect(questionHeading(1)).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(questionHeading(2)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(questionHeading(3)).toBeVisible();

  // The meter counts towards the question's minimum of 60 characters.
  await page.getByPlaceholder("Write your answer here").click();
  await page.keyboard.type("Hoisting moves declarations up");
  await expect(page.getByText("30 more characters to go")).toBeVisible();
  await page.keyboard.type(" to the top of their scope, so");
  await expect(page.getByText("Enough to submit")).toBeVisible();

  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Submit your answers?" })
    .getByRole("button", { name: "Submit quiz" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Answer review" }),
  ).toBeVisible();
  // The missed five-star "Must know" question comes first, ahead of
  // question 1.
  await expect(
    page
      .getByRole("list")
      .filter({ hasText: "Explain hoisting in your own words." })
      .getByRole("listitem")
      .first(),
  ).toContainText("What does typeof null return?");

  // The attempt is over and the video behind the result holds no claim, so
  // a bare number moves through the sidebar again.
  await page.keyboard.press("1");
  await expect(page).not.toHaveURL(/\/learn\//u);
});

test("a learner submits a quiz anyway with a written answer too short", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("quizshort");
  await academy.giveCourse(learner, course);
  await academy.createQuiz(course, 2, {
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which keyword declares a constant?",
        points: 1,
        options: [
          { text: "var", isCorrect: false },
          { text: "const", isCorrect: true },
          { text: "let", isCorrect: false },
        ],
      },
      {
        questionType: "short_answer",
        prompt: "Explain hoisting in your own words.",
        points: 2,
        answerLimits: { minLength: 60, maxLength: 1000 },
        options: [],
      },
    ],
  });

  await openLesson(page, course, 2);
  await openQuizFromMenu(page, 2);
  await page.getByText("const", { exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Question 2 of 2" }),
  ).toBeVisible();

  // 14 characters of the 60 the question asks for.
  await page.getByPlaceholder("Write your answer here").fill("Hoisting moves");

  // The footer says what is still missing on this question.
  await expect(
    page.getByText("Question 2 needs 46 more characters", { exact: true }),
  ).toBeVisible();

  // Submit is not held back: it opens the dialog, which says what is
  // missing and what it costs.
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Submit your answers?" });
  await expect(
    dialog.getByText("Question 2 needs 46 more characters"),
  ).toBeVisible();
  await expect(
    dialog.getByText("These questions score 0 if you submit now."),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Go to question 2" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Submit anyway" }).click();

  // The result: the choice counted, the short answer scored 0 and says why.
  await expect(
    page.getByRole("heading", { name: "Answer review" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: "Explain hoisting in your own words." }),
  ).toContainText("Too short");
});

test("a learner cannot submit a quiz anyway with a written answer too long", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("quizlong");
  await academy.giveCourse(learner, course);
  await academy.createQuiz(course, 2, {
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which keyword declares a constant?",
        points: 1,
        options: [
          { text: "var", isCorrect: false },
          { text: "const", isCorrect: true },
          { text: "let", isCorrect: false },
        ],
      },
      {
        questionType: "short_answer",
        prompt: "Explain hoisting in your own words.",
        points: 2,
        answerLimits: { minLength: 0, maxLength: 20 },
        options: [],
      },
    ],
  });

  await openLesson(page, course, 2);
  await openQuizFromMenu(page, 2);
  // Question 1 is left open, so the quiz has a question that would only
  // score 0 as well as one that cannot be handed in as it is.
  await page.getByRole("button", { name: "Next", exact: true }).click();
  const secondHeading = page.getByRole("heading", { name: "Question 2 of 2" });
  await expect(secondHeading).toBeVisible();

  // 30 characters where the question allows 20. An answer over its maximum
  // is not saved, so "Submit anyway" would grade something else in its place.
  const answer = page.getByPlaceholder("Write your answer here");
  await answer.fill("Hoisting moves declarations up");

  await page.getByRole("button", { name: "Submit", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Submit your answers?" });
  await expect(
    dialog.getByText("Question 2 is 10 characters over the limit"),
  ).toBeVisible();
  await expect(
    dialog.getByText("An answer needs changing before you can submit."),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Submit anyway" }),
  ).toHaveCount(0);

  // The dialog points at the answer to change, not at the first open
  // question; the learner is already on it, so its heading takes the focus.
  await dialog.getByRole("button", { name: "Go to question 2" }).click();
  await expect(dialog).toBeHidden();
  await expect(secondHeading).toBeFocused();

  // Once the answer is short enough, only the open question is left, and
  // the quiz can be handed in around it.
  await answer.fill("Hoisting moves up");
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(dialog.getByText("Question 1 is not answered")).toBeVisible();
  await dialog.getByRole("button", { name: "Submit anyway" }).click();
  await expect(
    page.getByRole("heading", { name: "Answer review" }),
  ).toBeVisible();
});
