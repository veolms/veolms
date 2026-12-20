/**
 * The edges of trying a quiz again: a retry opens filled in, so typing in it
 * must not save on every key; a save that fails when handing in is said, not
 * swallowed; a failed last try still has a way on; the submit dialog reads
 * out the "you haven't changed any answer" warning; and "your last answers
 * are filled in" is only said when something was carried over.
 */
import type { Page, Route } from "@playwright/test";

import {
  expect,
  lessonInList,
  openLesson,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

async function openQuizFromMenu(page: Page, lessonNumber: number) {
  await lessonInList(page, lessonNumber).hover();
  await page
    .getByRole("button", {
      name: new RegExp(`^Quiz for lecture ${lessonNumber}: `, "u"),
    })
    .click();
}

const next = (page: Page) =>
  page.getByRole("button", { name: "Next", exact: true }).click();
const pick = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).click();
const submitDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Submit your answers?" });
async function submit(page: Page) {
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await submitDialog(page).getByRole("button", { name: "Submit quiz" }).click();
}
const isAnswerSave = (url: string) =>
  /\/quiz-attempts\/[^/]+\/answers/u.test(url);

/** Lesson 2 gets a quiz of one choice (3 marks) and one written answer (1). */
async function quizWithWrittenAnswer(academy: Academy, label: string) {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner(label);
  await academy.giveCourse(learner, course);
  await academy.createQuiz(course, 2, {
    maxAttempts: 2,
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which keyword declares a constant?",
        points: 3,
        options: [
          { text: "var", isCorrect: false },
          { text: "const", isCorrect: true },
        ],
      },
      {
        questionType: "short_answer",
        prompt: "Explain hoisting in your own words.",
        points: 1,
        answerLimits: { minLength: 10, maxLength: 1000 },
        options: [],
      },
    ],
  });
  return course;
}

/** Try 1 on that quiz: the choice wrong, a written answer, handed in. */
async function failFirstTry(page: Page, course: TestCourse) {
  await openLesson(page, course, 2);
  await openQuizFromMenu(page, 2);
  await pick(page, "var");
  await next(page);
  await page
    .getByPlaceholder("Write your answer here")
    .fill("Hoisting moves declarations to the top");
  await submit(page);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
}

test("typing in a retry's filled-in written answer does not save on every key", async ({
  page,
  academy,
}) => {
  const course = await quizWithWrittenAnswer(academy, "retrytyping");
  await failFirstTry(page, course);
  await page.getByRole("button", { name: "Try again" }).click();
  await next(page);
  const answer = page.getByPlaceholder("Write your answer here");
  await expect(answer).toHaveValue("Hoisting moves declarations to the top");

  let saves = 0;
  page.on("request", (request) => {
    if (request.method() === "PUT" && isAnswerSave(request.url())) saves += 1;
  });

  // Eleven keys, a few hundredths of a second apart: well inside the pause
  // that waits before a save.
  await answer.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and so on.", { delay: 60 });
  await expect(answer).toHaveValue(
    "Hoisting moves declarations to the top and so on.",
  );
  // Wait out the pause so a save that is coming has been sent.
  await page.waitForTimeout(2_500);
  expect(saves).toBeLessThanOrEqual(3);
});

test("a save that fails when handing in a retry is said, and nothing is handed in", async ({
  page,
  academy,
}) => {
  const course = await quizWithWrittenAnswer(academy, "retrysavefail");
  await failFirstTry(page, course);
  await page.getByRole("button", { name: "Try again" }).click();
  await next(page);
  const answer = page.getByPlaceholder("Write your answer here");
  await expect(answer).toHaveValue("Hoisting moves declarations to the top");

  // From here no answer can be saved.
  const failSaves = (route: Route) =>
    route.request().method() === "PUT"
      ? route.abort("failed")
      : route.fallback();
  const answerSaves = (url: URL) => isAnswerSave(url.toString());
  await page.route(answerSaves, failSaves);
  await answer.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" again.");

  await submit(page);
  await expect(
    page.getByText(
      "We couldn't save your answers. Check your connection and try again.",
    ),
  ).toBeVisible();
  // Still on the quiz, not on a result.
  await expect(
    page.getByRole("button", { name: "Submit", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /You need|You passed/u }),
  ).toHaveCount(0);

  // The connection is back and the learner changes the answer: the notice goes.
  await page.unroute(answerSaves, failSaves);
  await answer.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" more.");
  await expect(
    page.getByText(
      "We couldn't save your answers. Check your connection and try again.",
    ),
  ).toHaveCount(0);
});

test("a retry handed in from another tab shows its result, not a save failure", async ({
  page,
  academy,
}) => {
  const course = await quizWithWrittenAnswer(academy, "retryothertab");
  await failFirstTry(page, course);
  let attemptUrl = "";
  page.on("request", (request) => {
    const found = /^(.*\/quiz-attempts\/[0-9a-f-]{36})(?:\/|$)/u.exec(
      request.url(),
    );
    if (found) attemptUrl = found[1]!;
  });
  await page.getByRole("button", { name: "Try again" }).click();
  await next(page);
  const answer = page.getByPlaceholder("Write your answer here");
  await expect(answer).toHaveValue("Hoisting moves declarations to the top");
  await expect.poll(() => attemptUrl).not.toBe("");

  // An edit that is not saved yet, then the same try is handed in elsewhere
  // (the page's own signed-in requests stand in for the other tab).
  await answer.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" again.");
  const handedIn = await page.request.post(`${attemptUrl}/submit`, {
    data: {},
  });
  expect(handedIn.status()).toBe(200);

  await submit(page);
  await expect(
    page.getByRole("heading", { name: /You need|You passed/u }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "We couldn't save your answers. Check your connection and try again.",
    ),
  ).toHaveCount(0);
});

test("a failed last try still has a way on", async ({ page, academy }) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("lasttryfailed");
  await academy.giveCourse(learner, course);
  // One try, which is the default.
  await academy.createQuiz(course, 2, {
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

  await openLesson(page, course, 2);
  await openQuizFromMenu(page, 2);
  await pick(page, "var");
  await submit(page);
  await expect(
    page.getByRole("heading", { name: "You need 70% more to pass" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);

  await page.getByRole("button", { name: "Continue course" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/learn/${course.slug}/lecture-3`, "u"),
  );
});

test("the submit dialog reads out that nothing was changed since the last try", async ({
  page,
  academy,
}) => {
  const course = await quizWithWrittenAnswer(academy, "retryunchanged");
  await failFirstTry(page, course);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByText("Your last answers are filled in."),
  ).toBeVisible();

  await next(page);
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(submitDialog(page)).toHaveAccessibleDescription(
    /haven't changed any answer/u,
  );
});

test("a retry after a blank try does not say answers are filled in", async ({
  page,
  academy,
}) => {
  const course = await quizWithWrittenAnswer(academy, "retryblank");
  await openLesson(page, course, 2);
  await openQuizFromMenu(page, 2);
  // Try 1: nothing answered, handed in anyway.
  await next(page);
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await submitDialog(page)
    .getByRole("button", { name: "Submit anyway" })
    .click();
  await page.getByRole("button", { name: "Try again" }).click();

  await expect(
    page.getByRole("heading", { name: "Question 1 of 2" }),
  ).toBeVisible();
  await expect(page.getByText("Your last answers are filled in.")).toHaveCount(
    0,
  );
  // Nothing was carried over, but every question is still marked to look at.
  await expect(page.getByText(/^\d+ to look at again$/u)).toBeVisible();
  await expect(page.getByText(/Your last answers are filled in/u)).toHaveCount(
    0,
  );

  await next(page);
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(submitDialog(page)).toBeVisible();
  await expect(
    page.getByText("You haven't changed any answer since your last try."),
  ).toHaveCount(0);
});
