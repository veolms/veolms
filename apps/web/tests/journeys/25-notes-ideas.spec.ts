/**
 * A one-idea lesson note. A course's owner writes the notes in the lesson
 * studio's Notes tab, one idea at a time: a question, the lines that answer
 * it, a quiz inside the idea, and a "Go deeper" fold for the rest. A learner
 * who opens the notes from the lesson's More menu sees each idea with its
 * place ("1 of 2"), and the fold stays closed until they open it.
 *
 * The quiz is a quiz of its own, attached to no lesson. Pictures are left
 * out: they need real media storage, which the journeys do not have.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import {
  expect,
  lessonInList,
  openLesson,
  test,
  type TestCourse,
} from "./support/test";

/** A published quiz with one question, attached to no lesson. */
async function noteQuiz(title: string) {
  const response = await fetch(`${CONTROL_URL}/note-quizzes`, {
    method: "POST",
    body: JSON.stringify({
      title,
      questions: [
        {
          questionType: "single_choice",
          prompt: "Who answers a request?",
          points: 1,
          options: [
            { text: "A server", isCorrect: true },
            { text: "A client", isCorrect: false },
          ],
        },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Note quiz: ${await response.text()}`);
}

/** The owner's lesson studio, with lesson 1's Notes tab open. */
async function openNotesTab(page: Page, course: TestCourse) {
  await page.goto(`/courses/${course.id}/edit/curriculum`);
  await page.getByText("1. Lesson 1").click({ timeout: 90_000 });
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Lesson notes" })).toBeVisible(
    { timeout: 90_000 },
  );
}

/** Save or Publish of the notes, found beside the notes' save state. */
function notesButton(page: Page, name: "Save" | "Publish") {
  return page
    .getByRole("status")
    .filter({
      hasText:
        /^(No notes yet|Not saved|Draft saved|Published|Published, with unpublished changes)$/u,
    })
    .locator("..")
    .getByRole("button", { name, exact: true });
}

function saveStatus(page: Page, words: string) {
  return page.getByRole("status").filter({ hasText: new RegExp(`^${words}$`) });
}

test("an owner writes a one-idea note and a learner reads it idea by idea", async ({
  page,
  academy,
}) => {
  // The studio's first build, the editor's chunk, then the player.
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await noteQuiz("Servers quiz");
  await academy.signInAsAdmin();
  await openNotesTab(page, course);
  const editor = page.getByRole("textbox", { name: "Lesson notes" });

  // The first idea: its question, its answer, a quiz, and a fold.
  await editor.click();
  await page.getByRole("button", { name: "Idea", exact: true }).click();
  await page.keyboard.type("What is a server?");
  await page.keyboard.press("Enter");
  await page.keyboard.type("A computer that answers requests.");
  await page.getByRole("button", { name: "Check yourself" }).click();
  await page
    .getByRole("dialog", { name: "Add a quiz" })
    .getByRole("button", { name: "Add Servers quiz" })
    .click();
  await expect(editor.getByText("Servers quiz")).toBeVisible();
  await page.getByRole("button", { name: "Go deeper", exact: true }).click();
  await page.keyboard.type("It runs all day.");

  // The second idea, started from inside the first.
  await page.getByRole("button", { name: "Idea", exact: true }).click();
  await page.keyboard.type("What is a client?");
  await expect(editor.getByText("What is a client?")).toBeVisible();

  await notesButton(page, "Save").click();
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  await notesButton(page, "Publish").click();
  await expect(saveStatus(page, "Published")).toBeVisible();

  // A learner opens the notes from the lesson's More menu.
  const learner = await academy.signedInLearner("ideareader");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await lessonInList(page, 1).hover();
  await page
    .getByRole("button", { name: "More for Lesson 1", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Notes" }).click();
  await expect(page).toHaveURL(/view=notes/u);

  await expect(
    page.getByRole("heading", { name: "What is a server?" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("1 of 2", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "What is a client?" }),
  ).toBeVisible();
  await expect(page.getByText("2 of 2", { exact: true })).toBeVisible();
  await expect(
    page.getByText("A computer that answers requests."),
  ).toBeVisible();

  // The quiz sits inside the first idea, and can be answered.
  const quiz = page.getByRole("region", { name: "Quiz: Servers quiz" });
  await expect(quiz).toBeVisible();
  await quiz.getByText("A server", { exact: true }).click();
  await quiz.getByRole("button", { name: "Check", exact: true }).click();
  await expect(quiz.getByRole("status")).toContainText("Right");

  // What the fold holds stays hidden until it is opened.
  await expect(page.getByText("It runs all day.")).toBeHidden();
  await page.getByText("Go deeper", { exact: true }).click();
  await expect(page.getByText("It runs all day.")).toBeVisible();
});
