/**
 * "Quiz settings" on the Edit lesson page. A quiz made there starts with
 * both shuffles on; a quiz already attached to the lesson keeps the shuffle
 * values it was saved with. The shuffles sit inside the closed "Additional
 * settings" list of the panel.
 */
import type { Page } from "@playwright/test";

import { expect, test, type TestCourse } from "./support/test";

/** The lesson's Quiz part, and its "Quiz settings" panel. */
async function openQuizPart(page: Page, course: TestCourse) {
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=quiz`,
  );
  return page.getByRole("complementary", { name: "Quiz settings" });
}

test("a new quiz starts with both shuffles on", async ({ page, academy }) => {
  // The Edit lesson page and the quiz builder are each built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();

  const settings = await openQuizPart(page, course);
  await page
    .getByRole("button", { name: "New quiz" })
    .first()
    .click({ timeout: 90_000 });
  await settings
    .getByRole("button", { name: /^Additional settings/u })
    .click({ timeout: 90_000 });

  await expect(
    settings.getByRole("switch", { name: "Shuffle questions" }),
  ).toBeChecked();
  await expect(
    settings.getByRole("switch", { name: "Shuffle answer options" }),
  ).toBeChecked();
});

test("an existing quiz keeps its saved shuffle values", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  // The helper attaches the quiz with both shuffles off.
  await academy.createQuiz(course, 1, {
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
  await academy.signInAsAdmin();

  const settings = await openQuizPart(page, course);
  await settings
    .getByRole("button", { name: /^Additional settings/u })
    .click({ timeout: 90_000 });

  await expect(
    settings.getByRole("switch", { name: "Shuffle questions" }),
  ).not.toBeChecked();
  await expect(
    settings.getByRole("switch", { name: "Shuffle answer options" }),
  ).not.toBeChecked();
});
