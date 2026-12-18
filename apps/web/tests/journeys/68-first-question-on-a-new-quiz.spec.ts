/**
 * A lesson with no quiz yet: the first thing an author does in its Quiz part
 * is press a question type under "Add a question". The quiz is made by that
 * first touch, and the question must survive it: it stays on the page and the
 * quiz counts it.
 */
import { expect, test } from "./support/test";

test("the first question added to a lesson with no quiz is kept", async ({
  page,
  academy,
}) => {
  // The editor is built on first use.
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const quizUrl = `/courses/${course.id}/edit/lessons/${course.lessons[1]!.id}?part=quiz`;
  await page.goto(quizUrl);

  const addChoice = page.getByRole("button", {
    name: "Single choice",
    exact: true,
  });
  await expect(addChoice).toBeVisible({ timeout: 90_000 });
  await addChoice.click();

  const prompt = page.getByRole("textbox", { name: "Question prompt" });
  await expect(prompt).toBeVisible({ timeout: 60_000 });
  // The quiz is made a moment later; the question must not go with it.
  await page.waitForTimeout(4_000);
  await expect(prompt).toBeVisible();

  // The quiz is made and the question is on it: the header counts it.
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("1 question", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
});
