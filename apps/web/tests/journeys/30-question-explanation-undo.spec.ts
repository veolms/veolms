/**
 * A question's explanation on the Edit lesson page can be removed, and the
 * removal taken back with "Undo" until it is saved. Saved without it, the
 * question has no explanation and offers "Add explanation".
 */
import type { Page } from "@playwright/test";

import { expect, test, type Academy, type TestCourse } from "./support/test";

const TITLE = "Modules in one question";
const PROMPT = "Why is a required module fast the second time?";
const EXPLANATION = "Because modules are cached.";

/** Staff open the lesson's Quiz part, then the question for editing. */
async function openQuestion(page: Page, course: TestCourse) {
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=quiz`,
  );
  await page
    .getByRole("button", { name: new RegExp(TITLE, "u") })
    .first()
    .click({ timeout: 90_000 });
  await page.getByRole("button", { name: PROMPT }).click({ timeout: 60_000 });
  await expect(
    page.getByRole("textbox", { name: "Question prompt" }),
  ).toBeVisible();
}

async function seed(academy: Academy) {
  const course = await academy.createCourse();
  await academy.createQuiz(course, 1, {
    title: TITLE,
    questions: [
      {
        questionType: "single_choice",
        prompt: PROMPT,
        points: 1,
        explanation: EXPLANATION,
        options: [
          { text: "It is cached", isCorrect: true },
          { text: "It is rewritten", isCorrect: false },
        ],
      },
    ],
  });
  await academy.signInAsAdmin();
  return course;
}

test("removing an explanation can be undone", async ({ page, academy }) => {
  test.setTimeout(240_000);
  const course = await seed(academy);
  await openQuestion(page, course);

  await expect(page.getByText(EXPLANATION)).toBeVisible();
  await page.getByRole("button", { name: "Remove explanation" }).click();
  await expect(page.getByText(EXPLANATION)).toHaveCount(0);
  await expect(page.getByText("Explanation removed")).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(EXPLANATION)).toBeVisible();
});

test("a removed explanation stays removed after saving", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await seed(academy);
  await openQuestion(page, course);

  await page.getByRole("button", { name: "Remove explanation" }).click();
  await page.getByRole("button", { name: "Done editing question" }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await page.waitForLoadState("networkidle");

  // Load the page again, so the answer comes from the server, and open the
  // question: no explanation, and "Add explanation" is offered.
  await page.reload();
  await openQuestion(page, course);
  await expect(
    page.getByRole("button", { name: "Add explanation" }),
  ).toBeVisible();
  await expect(page.getByText(EXPLANATION)).toHaveCount(0);
});
