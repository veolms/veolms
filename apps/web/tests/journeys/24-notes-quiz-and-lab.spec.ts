/**
 * A quiz and a lab inside a lesson's notes. Staff put them in from the notes
 * editor's pickers; a learner who reads the notes answers the quiz one
 * question at a time (a wrong answer says why, the right answer is never
 * shown after a miss) and solves the lab without leaving the note. A quiz
 * that was deleted after the notes were published is left out for learners
 * and shown to staff as a warning, and publishing notes that link a quiz
 * which is graded is refused in plain words.
 *
 * The quiz is a quiz of its own, attached to no lesson. The lab is an
 * ordinary function lab on the lesson.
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

const text = (value: string) => ({ type: "text", text: value });
const paragraph = (value: string) => ({
  type: "paragraph",
  content: [text(value)],
});

async function control<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${CONTROL_URL}${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`Control ${path}: ${result.error}`);
  return result as T;
}

/** A published quiz with one question, attached to no lesson. */
function noteQuiz(title: string) {
  return control<{ quizId: string }>("/note-quizzes", {
    title,
    questions: [
      {
        questionType: "single_choice",
        prompt: "Who answers a request?",
        points: 1,
        options: [
          { text: "Your API", isCorrect: true },
          {
            text: "The browser",
            isCorrect: false,
            feedback: "The browser is not in this exchange.",
          },
        ],
      },
    ],
  });
}

/** A published function lab on lesson 1: the starter fails, the answer passes. */
function lessonLab(course: TestCourse, title: string) {
  return control<{ assignmentId: string }>("/note-labs", {
    courseId: course.id,
    lessonId: course.lessons[0]!.id,
    title,
    statement: "Write `double(n)`. It returns n times two.",
    starter: "function double(n) {\n  return 1;\n}\n",
    answer: "function double(n) {\n  return n * 2;\n}\n",
    entry: { file: "index.js", name: "double" },
  });
}

async function writeNotes(
  course: TestCourse,
  blocks: unknown[],
  { publish = true }: { publish?: boolean } = {},
) {
  await control("/lesson-notes", {
    courseId: course.id,
    lessonId: course.lessons[0]!.id,
    doc: { schemaVersion: 1, blocks },
    publish,
  });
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

async function openNotesFromMenu(page: Page) {
  await lessonInList(page, 1).hover();
  await page
    .getByRole("button", {
      name: "Notes for lecture 1: Lesson 1",
      exact: true,
    })
    .click();
}

test("a learner answers a note's quiz and solves its lab inside the note", async ({
  page,
  academy,
}) => {
  // The player, the notes, the editor's chunk and the lab's runner build.
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("notelab");
  await academy.giveCourse(learner, course);
  const { quizId } = await noteQuiz("Requests quiz");
  const { assignmentId } = await lessonLab(course, "Double it");
  await writeNotes(course, [
    paragraph("An API answers requests."),
    { type: "quiz", quizId },
    {
      type: "heading",
      level: 2,
      id: "practice",
      toggle: true,
      open: false,
      content: [text("Practice")],
      children: [{ type: "lab", assignmentId }],
    },
  ]);

  // The lesson page asks for its lesson's practice ahead of time, once the
  // browser is idle: the same request the note's lab makes. A browser that
  // saves data does not do that, so any request for this lab comes from the
  // note's own block.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      value: { saveData: true, effectiveType: "4g" },
    });
  });
  const labRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(`/coding-assignments/${assignmentId}`)) {
      labRequests.push(request.url());
    }
  });

  await openLesson(page, course, 1);
  await openNotesFromMenu(page);
  await expect(page).toHaveURL(/view=notes/u);
  const quiz = page.getByRole("region", { name: "Quiz: Requests quiz" });
  await expect(quiz).toBeVisible({ timeout: 60_000 });

  // A wrong answer says why, and nothing more.
  await quiz.getByText("The browser", { exact: true }).click();
  await quiz.getByRole("button", { name: "Check", exact: true }).click();
  await expect(quiz.getByRole("status")).toContainText("Not quite");
  await expect(quiz.getByRole("status")).toContainText(
    "The browser is not in this exchange.",
  );
  await expect(quiz.getByText("Your API")).toBeVisible();
  await quiz.getByRole("button", { name: "Try again" }).click();
  await quiz.getByText("Your API", { exact: true }).click();
  await quiz.getByRole("button", { name: "Check", exact: true }).click();
  await expect(quiz.getByRole("status")).toContainText("Right");

  // The lab sits in a closed fold: nothing has asked for it yet.
  expect(labRequests).toEqual([]);

  // Open the fold, then the lab, and solve it in the note.
  await page.getByRole("heading", { name: "Practice" }).click();
  await expect.poll(() => labRequests.length).toBeGreaterThan(0);
  await page.getByRole("button", { name: /Double it/u }).click();
  const code = page.getByRole("textbox", { name: "Code editor, index.js" });
  await expect(code).toBeVisible({ timeout: 60_000 });
  await code.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("function double(n) {\n  return n * 2;\n}\n");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Test results" }),
  ).toContainText("2 / 2 passed", { timeout: 60_000 });
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Accepted" })).toBeVisible({
    timeout: 60_000,
  });

  // The full lab opens the same code, already solved.
  await page.getByRole("link", { name: "Open full lab" }).click();
  await expect(page).toHaveURL(/\/practice\//u);
  await expect(page.getByText("Solved", { exact: true }).first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByText("return n * 2").first()).toBeVisible();
});

test("a note whose quiz was deleted still reads, without the quiz", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const { quizId } = await noteQuiz("Deleted quiz");
  await writeNotes(course, [
    paragraph("The rest of the note stays."),
    { type: "quiz", quizId },
  ]);
  await control("/quiz-removals", { quizId });

  // A learner reads the note: the text is there, the quiz is not.
  const learner = await academy.signedInLearner("notegone");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await openNotesFromMenu(page);
  await expect(page.getByText("The rest of the note stays.")).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole("region", { name: /^Quiz:/u })).toHaveCount(0);

  // Staff see a warning card in its place.
  await academy.signInAsAdmin();
  await openNotesTab(page, course);
  await expect(
    page
      .getByRole("textbox", { name: "Lesson notes" })
      .getByText("This quiz can't be shown: it was deleted."),
  ).toBeVisible({ timeout: 60_000 });
});

test("staff add a quiz and a lab from the pickers, and a graded quiz is refused", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await noteQuiz("Staff picked quiz");
  await academy.signInAsAdmin();
  await openNotesTab(page, course);
  const editor = page.getByRole("textbox", { name: "Lesson notes" });

  // The quiz picker warns about graded questions and lists the quiz.
  await page.getByRole("button", { name: "Check yourself" }).click();
  const quizPicker = page.getByRole("dialog", { name: "Add a quiz" });
  await expect(
    quizPicker.getByText(
      "Learners can check these answers as often as they like. Don't reuse graded quiz questions here.",
    ),
  ).toBeVisible();
  await quizPicker
    .getByRole("button", { name: "Add Staff picked quiz" })
    .click();
  await expect(editor.getByText("Staff picked quiz")).toBeVisible();
  await expect(editor.getByText("1 question")).toBeVisible();

  // With no lab written yet, the lab picker says where to write one.
  await page.getByRole("button", { name: "Lab", exact: true }).click();
  const labPicker = page.getByRole("dialog", { name: "Add a lab" });
  await expect(labPicker.getByText(/no published labs/u)).toBeVisible();
  await expect(
    labPicker.getByText(/on the Edit lesson page's Practice/u),
  ).toBeVisible();
  await labPicker.getByRole("button", { name: "Close" }).click();

  await lessonLab(course, "Double it");
  await page.getByRole("button", { name: "Lab", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Add a lab" })
    .getByRole("button", { name: "Add Double it" })
    .click();
  await expect(editor.getByText("Double it")).toBeVisible();

  await savePageButton(page).click();
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  await publishNoteButton(page).click();
  await expect(saveStatus(page, "Published")).toBeVisible();

  // A quiz that is now graded (attached to a lesson) cannot be published.
  const graded = await academy.createQuiz(course, 2, {
    title: "Graded quiz",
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
  await writeNotes(
    course,
    [paragraph("Graded below."), { type: "quiz", quizId: graded.quizId }],
    { publish: false },
  );
  await openNotesTab(page, course);
  await expect(
    editor.getByText("This quiz can't be shown: it is now a graded quiz."),
  ).toBeVisible({ timeout: 60_000 });
  await publishNoteButton(page).click();
  await expect(
    page.getByText("Quiz 1: it is now a graded quiz.", { exact: false }),
  ).toBeVisible();
});

/** Replaces what a code editor holds. */
async function writeCode(page: Page, label: string, code: string) {
  const editor = page.getByRole("textbox", { name: label });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(code);
}

test("staff make a note's quiz and lab with New quiz and New lab", async ({
  page,
  academy,
}) => {
  // The editor's chunk and both builders are each built on first use.
  test.setTimeout(420_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  await openNotesTab(page, course);
  const editor = page.getByRole("textbox", { name: "Lesson notes" });
  await editor.click();
  await page.keyboard.type("Servers answer requests.");

  // Check yourself, then New quiz: one single-choice question, published.
  await page.getByRole("button", { name: "Check yourself" }).click();
  const quizPicker = page.getByRole("dialog", { name: "Add a quiz" });
  await quizPicker.getByRole("button", { name: "New quiz" }).click();
  await quizPicker
    .getByRole("textbox", { name: "Quiz title" })
    .fill("Requests check");
  await quizPicker.getByRole("button", { name: "Create and write it" }).click();

  const quizPanel = page.getByRole("dialog", { name: "Edit quiz" });
  await expect(quizPanel).toBeVisible();
  await quizPanel
    .getByRole("button", { name: "Single choice" })
    .click({ timeout: 60_000 });
  const prompt = quizPanel.getByRole("textbox", { name: "Question prompt" });
  await prompt.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Who answers a request?");
  // Option 1 is the right answer of a new question.
  await quizPanel
    .getByRole("textbox", { name: "Option 1", exact: true })
    .fill("The server");
  await quizPanel
    .getByRole("textbox", { name: "Option 2", exact: true })
    .fill("The page");
  await quizPanel
    .getByRole("button", { name: "Done editing question" })
    .click();
  await expect(quizPanel.getByText("Who answers a request?")).toBeVisible();
  // Save at the top after writing the question, then reopen the quiz to publish it.
  await quizPanel.getByRole("button", { name: "Done", exact: true }).click();
  await expect(quizPanel).toBeHidden();
  await savePageButton(page).click();
  await expect(saveStatus(page, "Saved")).toBeVisible();
  await expect(
    editor.getByText("This quiz can't be shown: it is not published."),
  ).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Edit quiz here" }).first().click();
  await expect(quizPanel).toBeVisible();
  // The menu closes on any scroll, and the panel may still be settling:
  // open it again until the choice is made.
  const visibility = quizPanel.getByRole("button", {
    name: "Quiz visibility: Draft (Hidden)",
  });
  await expect(visibility).toBeVisible({ timeout: 60_000 });
  await expect(async () => {
    if ((await visibility.getAttribute("aria-expanded")) !== "true") {
      await visibility.click({ timeout: 2_000 });
    }
    await quizPanel
      .getByRole("option", { name: "Published" })
      .click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(
    quizPanel.getByRole("button", { name: "Quiz visibility: Published" }),
  ).toBeVisible();
  await quizPanel.getByRole("button", { name: "Done", exact: true }).click();
  await expect(quizPanel).toBeHidden();
  await expect(editor.getByText("Requests check")).toBeVisible({
    timeout: 30_000,
  });

  // Lab, then New lab: a starter that fails, an answer and one test.
  await editor.getByText("Servers answer requests.").click();
  await page.keyboard.press("End");
  await page.getByRole("button", { name: "Lab", exact: true }).click();
  const labPicker = page.getByRole("dialog", { name: "Add a lab" });
  await labPicker.getByRole("button", { name: "New lab" }).click();
  await labPicker.getByRole("textbox", { name: "Lab title" }).fill("Triple it");
  await labPicker.getByRole("button", { name: "Create and write it" }).click();

  const labPanel = page.getByRole("dialog", { name: "Edit lab" });
  await expect(labPanel).toBeVisible();
  await labPanel
    .getByRole("textbox", { name: "Problem statement" })
    .click({ timeout: 60_000 });
  await page.keyboard.type("Write triple(n). It returns n times three.");

  await labPanel.getByRole("tab", { name: "Starter code" }).click();
  await labPanel
    .getByRole("textbox", { name: "Function the tests call" })
    .fill("triple");
  await writeCode(
    page,
    "Starter code, index.js",
    "function triple(n) {\n  return 0;\n}\n",
  );

  await labPanel.getByRole("tab", { name: "Answer" }).click();
  await labPanel.getByRole("button", { name: "Write the answer" }).click();
  await writeCode(
    page,
    "Answer files, index.js",
    "function triple(n) {\n  return n * 3;\n}\n",
  );

  await labPanel.getByRole("tab", { name: "Tests" }).click();
  await labPanel.getByRole("button", { name: "Add a test" }).click();
  await labPanel.getByRole("textbox", { name: "Test 1 arguments" }).fill("2");
  await labPanel
    .getByRole("textbox", { name: "Test 1 expected value" })
    .fill("6");

  await labPanel.getByRole("button", { name: "Publish version 1" }).click();
  await expect(
    labPanel.getByRole("button", { name: "Published", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await labPanel.getByRole("button", { name: "Done", exact: true }).click();
  await expect(labPanel).toBeHidden();

  // Both are in the note, and the notes save and publish.
  await expect(editor.getByText("Requests check")).toBeVisible();
  await expect(editor.getByText("Triple it")).toBeVisible({ timeout: 30_000 });
  await savePageButton(page).click();
  await expect(saveStatus(page, "Draft saved")).toBeVisible();
  await publishNoteButton(page).click();
  await expect(saveStatus(page, "Published")).toBeVisible();
});

test("a note's quiz that did not load keeps its card while it is tried again", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("noteretry");
  await academy.giveCourse(learner, course);
  const { quizId } = await noteQuiz("Retried quiz");
  await writeNotes(course, [{ type: "quiz", quizId }]);
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let broken = true;
  await page.route(`**/quizzes/${quizId}`, async (route) => {
    if (broken) {
      await route.fulfill({
        status: 500,
        json: {
          success: false,
          error: { code: "INTERNAL", message: "Something went wrong." },
        },
      });
      return;
    }
    await gate;
    await route.fallback();
  });

  await openLesson(page, course, 1);
  await openNotesFromMenu(page);
  const card = page.getByRole("region", { name: "Quiz", exact: true });
  const again = card.getByRole("button", { name: "Try again" });
  await expect(again).toBeVisible({ timeout: 60_000 });

  broken = false;
  await again.click();
  await expect(
    card.getByRole("button", { name: "Trying again…" }),
  ).toBeDisabled();

  release();
  await expect(
    page.getByRole("region", { name: "Quiz: Retried quiz" }),
  ).toBeVisible();
});
