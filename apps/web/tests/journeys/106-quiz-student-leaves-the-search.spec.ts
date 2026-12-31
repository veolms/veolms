/** A student opening beside the quizzes does not take the keyboard from the search. */
import { expect, test } from "./support/test";

test("a student that appears after the search was pressed leaves the keyboard there", async ({
  page,
  academy,
}) => {
  const label = `kept${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  await academy.giveCourse(await academy.createLearner(`ana${label}`), course);
  const quiz = await academy.createQuiz(course, 1, {
    title: `Sums ${label}`,
    questions: [
      {
        questionType: "single_choice",
        prompt: "2 + 2 = ?",
        points: 1,
        options: [
          { text: "4", isCorrect: true },
          { text: "5", isCorrect: false },
        ],
      },
    ],
  });
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/quizzes/${quiz.quizId}?tab=students`);
  const student = page.getByRole("button", {
    name: new RegExp(`ana${label}`, "u"),
  });
  const back = page
    .getByRole("complementary", { name: "Student details" })
    .getByRole("button", { name: `Sums ${label}`, exact: true });
  const search = page.getByRole("searchbox", { name: "Search quizzes" });

  // Nothing else pressed: the keyboard goes along, and Escape comes back.
  await student.click({ timeout: 90_000 });
  await expect(back).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/student=/u);

  // Both presses before the student is on the screen.
  await expect(student).toBeVisible();
  await student.evaluate(
    (row, box) => {
      (row as HTMLElement).click();
      (box as HTMLElement).focus();
    },
    await search.elementHandle(),
  );
  await expect(back).toBeVisible();
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).not.toBeFocused();
  await expect(page).toHaveURL(/student=/u);
  await expect(back).toBeVisible();
});
