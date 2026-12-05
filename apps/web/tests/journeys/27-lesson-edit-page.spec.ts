/**
 * The Edit lesson page: staff open a lesson on its own page from the
 * curriculum (a new tab), go to its Notes, write an idea, and make the
 * idea's quiz and a lab without leaving the note. The quiz and the lab are
 * written in the builder panel that opens over the notes. Notes that link a
 * quiz not yet published are refused, in words; once the quiz and the lab
 * are published, so are the notes.
 *
 * A learner then reads the notes: the quiz and the lab are there, and the
 * quiz can be answered. A lab made from a note lives only in the note: the
 * lesson's lab list and the course's practice list leave it out, while an
 * ordinary lab of the same lesson stays in both.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import { expect, lessonInList, openLesson, test } from "./support/test";

const QUESTION = "What does a server do?";
const LAB_TITLE = "Triple it";

/**
 * Save or Publish of the notes, in the bar above them. On the Edit lesson
 * page the lesson's own button is "Save lesson".
 */
function notesButton(page: Page, name: "Save" | "Publish note") {
  return page
    .getByRole("complementary", { name: "This note" })
    .getByRole("button", { name, exact: true });
}

function saveStatus(page: Page, words: string) {
  return page.getByRole("status").filter({ hasText: new RegExp(`^${words}$`) });
}

/** Replaces what a code editor holds. */
async function writeCode(page: Page, label: string, code: string) {
  const editor = page.getByRole("textbox", { name: label });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(code);
}

test("staff build a lesson's note quiz and lab on the Edit lesson page, and a learner uses them in the note", async ({
  page,
  academy,
}) => {
  // The course editor, the Edit lesson page, the notes editor, both
  // builders and the learner's lesson page are each built on first use.
  test.setTimeout(480_000);
  const course = await academy.createCourse();
  const lesson = course.lessons[0]!;
  await academy.signInAsAdmin();

  // ---------------------------------------------- staff: open the page
  await page.goto(`/courses/${course.id}/edit/curriculum`);
  await expect(page.getByText("1. Lesson 1")).toBeVisible({ timeout: 90_000 });
  const [editPage] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Edit lesson" }).first().click(),
  ]);
  // The new tab is held to the same rule as the test's own page.
  const crashes: string[] = [];
  editPage.on("pageerror", (error) => crashes.push(error.message));
  await expect(editPage).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/lessons/${lesson.id}`, "u"),
    { timeout: 60_000 },
  );

  await editPage
    .getByRole("navigation", { name: "Lesson parts" })
    .getByRole("button", { name: /^Notes/u })
    .click({ timeout: 90_000 });
  await expect(editPage).toHaveURL(/[?&]part=notes/u);
  const notes = editPage.getByRole("textbox", { name: "Lesson notes" });
  await expect(notes).toBeVisible({ timeout: 90_000 });

  // ------------------------------------------------------- an idea
  await notes.click();
  await editPage.getByRole("button", { name: "Idea", exact: true }).click();
  await editPage.keyboard.type(QUESTION);
  await editPage.keyboard.press("Enter");
  await editPage.keyboard.type("It answers requests.");

  // --------------------------------- Check yourself, then New quiz
  await editPage.getByRole("button", { name: "Check yourself" }).click();
  const quizPicker = editPage.getByRole("dialog", { name: "Add a quiz" });
  await quizPicker.getByRole("button", { name: "New quiz" }).click();
  // Named after the idea's question.
  await expect(
    quizPicker.getByRole("textbox", { name: "Quiz title" }),
  ).toHaveValue(QUESTION);
  await quizPicker.getByRole("button", { name: "Create and write it" }).click();

  // The quiz builder opens over the notes: two single-choice questions.
  const quizPanel = editPage.getByRole("dialog", { name: "Edit quiz" });
  await expect(quizPanel).toBeVisible();
  const questions = [
    {
      prompt: "Who answers a request?",
      right: "The server",
      wrong: "The page",
    },
    {
      prompt: "Who sends a request?",
      right: "The client",
      wrong: "The server",
    },
  ];
  for (const question of questions) {
    await quizPanel
      .getByRole("button", { name: "Single choice" })
      .click({ timeout: 60_000 });
    const prompt = quizPanel.getByRole("textbox", { name: "Question prompt" });
    await prompt.click();
    await editPage.keyboard.press("ControlOrMeta+A");
    await editPage.keyboard.type(question.prompt);
    // Option 1 is the right answer of a new question.
    await quizPanel
      .getByRole("textbox", { name: "Option 1", exact: true })
      .fill(question.right);
    await quizPanel
      .getByRole("textbox", { name: "Option 2", exact: true })
      .fill(question.wrong);
    await quizPanel
      .getByRole("button", { name: "Done editing question" })
      .click();
    await expect(quizPanel.getByText(question.prompt)).toBeVisible();
  }
  await expect(
    quizPanel.getByRole("status").filter({ hasText: "Saving…" }),
  ).toHaveCount(0);

  // Closed before it is published: the note says the quiz can't be shown.
  await quizPanel.getByRole("button", { name: "Done", exact: true }).click();
  await expect(quizPanel).toBeHidden();
  await expect(
    notes.getByText("This quiz can't be shown: it is not published."),
  ).toBeVisible({ timeout: 30_000 });

  // Publishing the notes now is refused, and says which quiz and why.
  await notesButton(editPage, "Save").click();
  await expect(saveStatus(editPage, "Draft saved")).toBeVisible();
  await notesButton(editPage, "Publish note").click();
  await expect(
    editPage
      .getByRole("alert")
      .filter({ hasText: "Quiz 1: it is not published." }),
  ).toBeVisible();
  await expect(saveStatus(editPage, "Draft saved")).toBeVisible();

  // Back into the quiz from the idea's settings, and publish it there.
  await notes.getByText(QUESTION).click();
  await editPage
    .getByRole("button", { name: "Edit quiz here" })
    .first()
    .click();
  await expect(quizPanel).toBeVisible();
  // Visibility: Published publishes the quiz. The menu closes on any
  // scroll, and the panel may still be settling as it opens: open it again
  // until the choice is made.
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
  await expect(notes.getByText("2 questions")).toBeVisible({ timeout: 30_000 });

  // ------------------------------------------------ Lab, then New lab
  await notes.getByText("It answers requests.").click();
  await editPage.keyboard.press("End");
  await editPage.getByRole("button", { name: "Lab", exact: true }).click();
  const labPicker = editPage.getByRole("dialog", { name: "Add a lab" });
  await labPicker.getByRole("button", { name: "New lab" }).click();
  await labPicker.getByRole("textbox", { name: "Lab title" }).fill(LAB_TITLE);
  await labPicker.getByRole("button", { name: "Create and write it" }).click();

  // The lab's editor opens over the notes: a statement, a starter that
  // fails, a correct answer, and two tests.
  const labPanel = editPage.getByRole("dialog", { name: "Edit lab" });
  await expect(labPanel).toBeVisible();
  const statement = labPanel.getByRole("textbox", {
    name: "Problem statement",
  });
  await statement.click({ timeout: 60_000 });
  await editPage.keyboard.type("Write triple(n). It returns n times three.");

  await labPanel.getByRole("tab", { name: "Starter code" }).click();
  await labPanel
    .getByRole("textbox", { name: "Function the tests call" })
    .fill("triple");
  await writeCode(
    editPage,
    "Starter code, index.js",
    "function triple(n) {\n  return 0;\n}\n",
  );

  await labPanel.getByRole("tab", { name: "Answer" }).click();
  await labPanel.getByRole("button", { name: "Write the answer" }).click();
  await writeCode(
    editPage,
    "Answer files, index.js",
    "function triple(n) {\n  return n * 3;\n}\n",
  );

  await labPanel.getByRole("tab", { name: "Tests" }).click();
  for (const [index, [args, expected]] of [
    ["2", "6"],
    ["5", "15"],
  ].entries()) {
    await labPanel.getByRole("button", { name: "Add a test" }).click();
    await labPanel
      .getByRole("textbox", { name: `Test ${index + 1} arguments` })
      .fill(args!);
    await labPanel
      .getByRole("textbox", { name: `Test ${index + 1} expected value` })
      .fill(expected!);
  }

  // Publish checks that the answer passes and the starter fails.
  await labPanel.getByRole("button", { name: "Publish version 1" }).click();
  await expect(
    labPanel.getByRole("button", { name: "Published", exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await labPanel.getByRole("button", { name: "Done", exact: true }).click();
  await expect(labPanel).toBeHidden();
  await expect(notes.getByText(LAB_TITLE)).toBeVisible({ timeout: 30_000 });

  // ------------------------------------------------ publish the notes
  await notesButton(editPage, "Save").click();
  await expect(saveStatus(editPage, "Draft saved")).toBeVisible();
  await notesButton(editPage, "Publish note").click();
  await expect(saveStatus(editPage, "Published")).toBeVisible();

  // An edit to the published quiz reaches learners once it is published.
  // The published quiz's card shows its title (the question) too: the
  // idea's question comes first.
  await notes.getByText(QUESTION).first().click();
  await editPage
    .getByRole("button", { name: "Edit quiz here" })
    .first()
    .click();
  await expect(quizPanel).toBeVisible();
  await quizPanel
    .getByRole("button", { name: "Who answers a request?" })
    .click({ timeout: 60_000 });
  const editedPrompt = quizPanel.getByRole("textbox", {
    name: "Question prompt",
  });
  await editedPrompt.click();
  await editPage.keyboard.press("ControlOrMeta+A");
  await editPage.keyboard.type("Who answers a request first?");
  await quizPanel
    .getByRole("button", { name: "Done editing question" })
    .click();
  await quizPanel.getByRole("button", { name: "Publish changes" }).click();
  await expect(quizPanel.getByText("Unpublished changes")).toHaveCount(0, {
    timeout: 30_000,
  });
  await quizPanel.getByRole("button", { name: "Done", exact: true }).click();
  await expect(quizPanel).toBeHidden();

  expect(crashes, "The Edit lesson page threw errors nobody caught").toEqual(
    [],
  );
  await editPage.close();

  // --------------------------------------------------- the learner
  // An ordinary lab on the same lesson: the lab lists must still show it.
  const otherLab = await fetch(`${CONTROL_URL}/note-labs`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: lesson.id,
      title: "Double it",
      statement: "Write `double(n)`. It returns n times two.",
      starter: "function double(n) {\n  return 1;\n}\n",
      answer: "function double(n) {\n  return n * 2;\n}\n",
      entry: { file: "index.js", name: "double" },
    }),
  });
  if (!otherLab.ok) throw new Error(`Lab setup: ${await otherLab.text()}`);
  const { assignmentId: otherLabId } = (await otherLab.json()) as {
    assignmentId: string;
  };

  const learner = await academy.signedInLearner("lessonpage");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await lessonInList(page, 1).hover();
  await page
    .getByRole("button", { name: "More for Lesson 1", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Notes" }).click();
  await expect(page).toHaveURL(/view=notes/u);

  // The quiz and the lab are in the note, and the quiz can be answered.
  const quiz = page.getByRole("region", { name: `Quiz: ${QUESTION}` });
  await expect(quiz).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Who answers a request first?")).toBeVisible();
  await quiz.getByText("The server", { exact: true }).click();
  await quiz.getByRole("button", { name: "Check", exact: true }).click();
  await expect(quiz.getByRole("status")).toContainText("Right");
  await expect(
    page.getByRole("button", { name: new RegExp(LAB_TITLE, "u") }),
  ).toBeVisible();

  // The lesson's lab list holds only the ordinary lab: Coding practice
  // opens it at once, with no list to pick from.
  await lessonInList(page, 1).hover();
  await page
    .getByRole("button", { name: "More for Lesson 1", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Coding practice" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/practice/${course.slug}/${otherLabId}`, "u"),
    { timeout: 60_000 },
  );

  // The course's practice list: the ordinary lab, not the note's.
  await page.goto(`/practice/${course.slug}`);
  await expect(page.getByText("Double it").first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByText(LAB_TITLE)).toHaveCount(0);
});

/**
 * One note quiz open in two places: a question left open in the Quiz part,
 * then the same question changed from the note's "Edit quiz here". Back on
 * Quiz, the question shows the change, and the copy that stayed open does
 * not write its old text back over it.
 */
test("a quiz question changed from the note is not undone by the copy left open in the Quiz part", async ({
  page,
  academy,
}) => {
  // The Edit lesson page, the notes editor and the quiz builders are each
  // built on first use.
  test.setTimeout(480_000);
  const course = await academy.createCourse();
  const lesson = course.lessons[0]!;
  const QUIZ_TITLE = "Servers in one question";
  const OLD_PROMPT = "Who answers a request?";
  const NEW_PROMPT = "Who answers a request first?";

  // A published one-question quiz inside lesson 1's note, in an idea.
  const madeQuiz = await fetch(`${CONTROL_URL}/note-quizzes`, {
    method: "POST",
    body: JSON.stringify({
      title: QUIZ_TITLE,
      questions: [
        {
          questionType: "single_choice",
          prompt: OLD_PROMPT,
          points: 1,
          options: [
            { text: "A server", isCorrect: true },
            { text: "A client", isCorrect: false },
          ],
        },
      ],
    }),
  });
  if (!madeQuiz.ok) throw new Error(`Note quiz: ${await madeQuiz.text()}`);
  const { quizId } = (await madeQuiz.json()) as { quizId: string };
  const madeNotes = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: lesson.id,
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "idea",
            id: "what-is-a-server",
            question: [{ type: "text", text: QUESTION }],
            children: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "It answers requests." }],
              },
              { type: "quiz", quizId },
            ],
          },
        ],
      },
      publish: true,
    }),
  });
  if (!madeNotes.ok) {
    throw new Error(`Lesson notes: ${await madeNotes.text()}`);
  }
  await academy.signInAsAdmin();

  const crashes: string[] = [];
  page.on("pageerror", (error) => crashes.push(error.message));
  const parts = page.getByRole("navigation", { name: "Lesson parts" });

  // ------------------------------- Quiz: open question 1 and leave it open
  await page.goto(`/courses/${course.id}/edit/lessons/${lesson.id}?part=quiz`);
  await page
    .getByRole("button", { name: new RegExp(QUIZ_TITLE, "u") })
    .first()
    .click({ timeout: 90_000 });
  // A first change here starts the quiz's unpublished changes, so both
  // places then edit the same copy of the question. Starting that copy
  // keeps the question in edit mode.
  await page
    .getByRole("button", { name: OLD_PROMPT })
    .click({ timeout: 60_000 });
  await page
    .getByRole("textbox", { name: "Option 2", exact: true })
    .fill("A browser");
  await expect(page.getByText("Unpublished changes")).toBeVisible({
    timeout: 30_000,
  });
  await page.waitForLoadState("networkidle");
  await expect(
    page.getByRole("textbox", { name: "Question prompt" }),
  ).toBeVisible();

  // ----------------------- Notes: change question 1 from "Edit quiz here"
  await parts.getByRole("button", { name: /^Notes/u }).click();
  const notes = page.getByRole("textbox", { name: "Lesson notes" });
  await expect(notes).toBeVisible({ timeout: 90_000 });
  await notes.getByText(QUESTION).first().click();
  await page.getByRole("button", { name: "Edit quiz here" }).first().click();
  const quizPanel = page.getByRole("dialog", { name: "Edit quiz" });
  await expect(quizPanel).toBeVisible();
  await quizPanel
    .getByRole("button", { name: OLD_PROMPT })
    .click({ timeout: 60_000 });
  await quizPanel.getByRole("textbox", { name: "Question prompt" }).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(NEW_PROMPT);
  await quizPanel
    .getByRole("button", { name: "Done editing question" })
    .click();
  await expect(quizPanel.getByText(NEW_PROMPT)).toBeVisible();
  await expect(
    quizPanel.getByRole("status").filter({ hasText: "Saving…" }),
  ).toHaveCount(0);
  await quizPanel.getByRole("button", { name: "Done", exact: true }).click();
  await expect(quizPanel).toBeHidden();

  // ------------- Quiz again: the change shows, and survives a fold + reload
  await parts.getByRole("button", { name: /^Quiz/u }).click();
  const changed = page.getByRole("button", { name: NEW_PROMPT });
  await expect(changed).toBeVisible({ timeout: 30_000 });
  // A press on the question: it opens fresh, and sends nothing old.
  await changed.click();
  // Whatever the fold sends must reach the server before the reload.
  await page.waitForLoadState("networkidle");

  await page.reload();
  await expect(page.getByRole("button", { name: NEW_PROMPT })).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.getByRole("button", { name: OLD_PROMPT })).toHaveCount(0);

  expect(crashes, "The Edit lesson page threw errors nobody caught").toEqual(
    [],
  );
});

test("staff change a quiz's right answer on the Quiz part, and a learner who picks it is told it is right", async ({
  page,
  academy,
}) => {
  test.setTimeout(480_000);
  const course = await academy.createCourse();
  const lesson = course.lessons[0]!;
  const QUIZ_TITLE = "Answers check";
  const PROMPT = "Which port answers HTTP by default?";
  const OPTION_1 = "Port 22";
  const OPTION_2 = "Port 80";

  const madeQuiz = await fetch(`${CONTROL_URL}/note-quizzes`, {
    method: "POST",
    body: JSON.stringify({
      title: QUIZ_TITLE,
      questions: [
        {
          questionType: "single_choice",
          prompt: PROMPT,
          points: 1,
          options: [
            { text: OPTION_1, isCorrect: true },
            { text: OPTION_2, isCorrect: false },
          ],
        },
      ],
    }),
  });
  if (!madeQuiz.ok) throw new Error(`Note quiz: ${await madeQuiz.text()}`);
  const { quizId } = (await madeQuiz.json()) as { quizId: string };
  const madeNotes = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: lesson.id,
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "idea",
            id: "http-port",
            question: [{ type: "text", text: "What port does HTTP use?" }],
            children: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Servers listen on a port." }],
              },
              { type: "quiz", quizId },
            ],
          },
        ],
      },
      publish: true,
    }),
  });
  if (!madeNotes.ok) {
    throw new Error(`Lesson notes: ${await madeNotes.text()}`);
  }

  await academy.signInAsAdmin();
  const crashes: string[] = [];
  page.on("pageerror", (error) => crashes.push(error.message));

  await page.goto(`/courses/${course.id}/edit/lessons/${lesson.id}?part=quiz`);
  await page.getByRole("button", { name: PROMPT }).click({ timeout: 90_000 });
  await page.getByRole("radio", { name: "Mark option 2 as correct" }).click();
  await page.getByRole("button", { name: "Done editing question" }).click();
  await page.getByRole("button", { name: "Publish changes" }).click();
  await expect(page.getByText("Unpublished changes")).toHaveCount(0, {
    timeout: 30_000,
  });

  const learner = await academy.signedInLearner("quizanswer");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await lessonInList(page, 1).hover();
  await page
    .getByRole("button", { name: "More for Lesson 1", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Notes" }).click();
  await expect(page).toHaveURL(/view=notes/u);

  const quiz = page.getByRole("region", { name: `Quiz: ${QUIZ_TITLE}` });
  await expect(quiz).toBeVisible({ timeout: 60_000 });
  await quiz.getByText(OPTION_2, { exact: true }).click();
  await quiz.getByRole("button", { name: "Check", exact: true }).click();
  await expect(quiz.getByRole("status")).toContainText("Right");

  expect(crashes, "The Edit lesson page threw errors nobody caught").toEqual(
    [],
  );
});
