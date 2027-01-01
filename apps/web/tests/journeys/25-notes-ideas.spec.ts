/**
 * A one-idea lesson note. A course's owner writes the notes in Notes on the
 * lesson's Edit lesson page, one idea at a time: a question, the lines that answer
 * it, a quiz inside the idea, and a "Go deeper" fold for the rest. A learner
 * who opens the notes from the lesson card's Notes button sees each idea with its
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

/** Lesson 1's Edit lesson page, open on Notes. */
async function openNotesTab(page: Page, course: TestCourse) {
  const lessonId = course.lessons[0]!.id;
  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}?part=notes`);
  await expect(page.getByRole("textbox", { name: "Lesson notes" })).toBeVisible(
    { timeout: 90_000 },
  );
}

/** The page's top Save button. */
function savePageButton(page: Page) {
  return page.getByRole("button", { name: "Save", exact: true });
}

/** Publish of the notes, in the Edit lesson page's right panel. */
function publishNoteButton(page: Page) {
  return page
    .getByRole("complementary", { name: "This note" })
    .getByRole("button", { name: "Publish note", exact: true });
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

  await savePageButton(page).click();
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  await publishNoteButton(page).click();
  await expect(saveStatus(page, "Published")).toBeVisible();

  // A learner opens the notes from the lesson card's Notes button.
  const learner = await academy.signedInLearner("ideareader");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await lessonInList(page, 1).hover();
  await page
    .getByRole("button", {
      name: "Notes for lecture 1: Lesson 1",
      exact: true,
    })
    .click();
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

// An imported note marks lines the way Notion does: ➡️ before what the code
// did, ⚠️ before a mistake. The learner reads the same marks, without their
// boxes, and a mistake also says it is one, even when its words sit in the
// lines under it. A heading with an odd name ("constructor") is just text.
const line = (text: string) => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const mistake = (text: string) => ({
  type: "callout",
  icon: "⚠️",
  color: "gray_background",
  gap: 8,
  content: [{ type: "text", text }],
  children: [],
});
const mistakeBelow = (text: string) => ({
  ...mistake(""),
  content: [],
  children: [line(text)],
});

test("a learner reads an imported note's takeaway and mistakes with their marks", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const response = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "idea",
            id: "how-do-you-run-a-file",
            question: [{ type: "text", text: "How do you run a file?" }],
            children: [
              {
                type: "code",
                language: "plain",
                caption: [],
                wrap: false,
                code: "> node index.js\nHello",
              },
              line("➡️ Type node and the file name."),
            ],
          },
          {
            type: "heading",
            level: 2,
            id: "constructor",
            toggle: false,
            content: [{ type: "text", text: "constructor" }],
          },
          line("A class runs it when it makes an object."),
          {
            type: "heading",
            level: 2,
            id: "mistakes-to-avoid",
            toggle: true,
            content: [{ type: "text", text: "Mistakes to avoid" }],
            children: [
              mistake("Node.js finds my file next to my script."),
              line("It looks in the terminal's folder."),
              mistakeBelow("Node.js reads .env by itself."),
              line("It needs --env-file=.env."),
            ],
          },
        ],
      },
      publish: true,
    }),
  });
  if (!response.ok) throw new Error(`Lesson notes: ${await response.text()}`);

  const learner = await academy.signedInLearner("plainreader");
  await academy.giveCourse(learner, course);
  await page.goto(`/learn/${course.slug}/lecture-1?view=notes`);

  // What the code did keeps the arrow it was marked with.
  await expect(page.getByText("Type node and the file name.")).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByText("➡️", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "constructor", exact: true }),
  ).toBeVisible();

  // The mistakes wait in their fold; opened, each is named as a mistake.
  const wrong = page.getByText(
    "Mistake: Node.js finds my file next to my script.",
  );
  await expect(wrong).toBeHidden();
  await page.getByRole("heading", { name: "Mistakes to avoid" }).click();
  await expect(wrong).toBeVisible();
  await expect(
    page.getByText("It looks in the terminal's folder."),
  ).toBeVisible();
  await expect(
    page.getByText("Mistake: Node.js reads .env by itself."),
  ).toBeVisible();
  await expect(page.getByText("⚠️", { exact: true })).toHaveCount(2);
});
