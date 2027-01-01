/**
 * The counts on the Edit lesson page agree with what the lesson holds after
 * a delete. Staff delete one of the note's quizzes in the quiz builder, in
 * another tab (a note card's "Edit quiz" opens it there), and come back:
 * the Quiz header, the Quiz number in "Lesson parts" and the Notes header
 * all leave it out, without a reload. Staff delete the note's lab in
 * Practice: the Notes header no longer counts a lab.
 */
import type { Locator, Page } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import { expect, test, type Academy, type TestCourse } from "./support/test";

async function control<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${CONTROL_URL}${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`Control ${path}: ${result.error}`);
  return result as T;
}

/** A published one-question quiz on no lesson, for a note. */
function noteQuiz(title: string) {
  return control<{ quizId: string }>("/note-quizzes", {
    title,
    questions: [
      {
        questionType: "single_choice",
        prompt: `${title}: who answers a request?`,
        points: 1,
        options: [
          { text: "A server", isCorrect: true },
          { text: "A browser", isCorrect: false },
        ],
      },
    ],
  });
}

/** Lesson 1's note, published: one idea per block given. */
function writeNotes(course: TestCourse, blocks: unknown[]) {
  return control("/lesson-notes", {
    courseId: course.id,
    lessonId: course.lessons[0]!.id,
    doc: {
      schemaVersion: 1,
      blocks: blocks.map((block, index) => ({
        type: "idea",
        id: `idea-${index + 1}`,
        question: [{ type: "text", text: `Idea ${index + 1}?` }],
        children: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: `The answer to idea ${index + 1}.` },
            ],
          },
          block,
        ],
      })),
    },
    publish: true,
  });
}

function lessonAddress(course: TestCourse, part: string) {
  return `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=${part}`;
}

/** A part's header: its title and the facts beside it. */
function partHeader(page: Page, title: string): Locator {
  return page
    .getByRole("heading", { name: title, level: 2, exact: true })
    .locator("xpath=..");
}

/** A part's row in "Lesson parts", with its count. */
function partRow(page: Page, label: string): Locator {
  return page
    .getByRole("navigation", { name: "Lesson parts" })
    .getByRole("button", { name: new RegExp(`^${label}`) });
}

async function seedQuizzes(academy: Academy) {
  const course = await academy.createCourse();
  await academy.createQuiz(course, 1, {
    title: "The lesson's own quiz",
    questions: [
      {
        questionType: "single_choice",
        prompt: "What does an operating system do?",
        points: 5,
        options: [
          { text: "Runs programs on the hardware", isCorrect: true },
          { text: "Draws web pages", isCorrect: false },
        ],
      },
    ],
  });
  const first = await noteQuiz("Check yourself one");
  const second = await noteQuiz("Check yourself two");
  await writeNotes(course, [
    { type: "quiz", quizId: first.quizId },
    { type: "quiz", quizId: second.quizId },
  ]);
  await academy.signInAsAdmin();
  return { course, deleted: first.quizId };
}

test("a note's quiz deleted in another tab leaves every count on the Edit lesson page in agreement", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const { course, deleted } = await seedQuizzes(academy);

  // The lesson's own quiz and the two in its note.
  await page.goto(lessonAddress(course, "quiz"));
  const quizHeader = partHeader(page, "Quiz");
  await expect(quizHeader.getByText("3 quizzes", { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  await expect(
    quizHeader.getByText("3 published", { exact: true }),
  ).toBeVisible();
  await expect(partRow(page, "Quiz")).toHaveAccessibleName(/^Quiz\s*3$/);

  // The quiz builder, in a tab of its own, deletes one of the note's quizzes.
  const builder = await page.context().newPage();
  await builder.goto(`/quizzes/${deleted}?tab=edit`);
  await builder
    .getByRole("button", { name: "Delete quiz" })
    .click({ timeout: 90_000 });
  const confirm = builder.getByRole("dialog", { name: "Delete this Quiz?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Yes, Delete Quiz" }).click();
  // The dialog closes only once the quiz is deleted. (Its button only
  // changes its words while the delete is still on its way.)
  await expect(confirm).toBeHidden({ timeout: 30_000 });
  await builder.close();

  // Back on the Edit lesson page, with no reload. A person's browser tells
  // the page it is shown again ("visibilitychange") when they switch back to
  // its tab. Headless Chrome counts every tab as shown and never says so, so
  // the test says it the way the browser does.
  await page.bringToFront();
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
  await expect(quizHeader.getByText("2 quizzes", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    quizHeader.getByText("2 published", { exact: true }),
  ).toBeVisible();
  await expect(partRow(page, "Quiz")).toHaveAccessibleName(/^Quiz\s*2$/);

  // The note itself now holds one quiz that still exists.
  await partRow(page, "Notes").click();
  const notesHeader = partHeader(page, "Notes");
  await expect(notesHeader.getByText("1 quiz", { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  await expect(notesHeader.getByText(/\d+ quizzes/)).toHaveCount(0);
});

test("a note's lab deleted in Practice is no longer counted in the Notes header", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  const { assignmentId } = await control<{ assignmentId: string }>(
    "/note-labs",
    {
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
      title: "Double a number",
      statement: "Write `double(n)`. It returns n times two.",
      starter: "function double(n) {\n  return 1;\n}\n",
      answer: "function double(n) {\n  return n * 2;\n}\n",
      entry: { file: "index.js", name: "double" },
    },
  );
  await writeNotes(course, [{ type: "lab", assignmentId }]);
  await academy.signInAsAdmin();

  await page.goto(lessonAddress(course, "notes"));
  const notesHeader = partHeader(page, "Notes");
  await expect(notesHeader.getByText("1 lab", { exact: true })).toBeVisible({
    timeout: 90_000,
  });

  // Practice opens the lesson's lab; its Settings delete it.
  await partRow(page, "Practice").click();
  await page.getByRole("tab", { name: "Settings" }).click({ timeout: 90_000 });
  await page.getByRole("button", { name: "Delete lab" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("No labs yet", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  // The delete waits for the page's one Save, which asks once more.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page
    .getByRole("button", { name: "Save and delete", exact: true })
    .click();

  await partRow(page, "Notes").click();
  await expect(notesHeader.getByText("1 idea", { exact: true })).toBeVisible();
  await expect(notesHeader.getByText(/\d+ labs?$/)).toHaveCount(0);
});

test("a question added, taken back with Undo and put back with Redo is counted right in the quiz list", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const course = await academy.createCourse();
  const title = `Counted ${course.id.slice(0, 8)}`;
  await academy.createQuiz(course, 1, {
    title,
    questions: [
      {
        questionType: "single_choice",
        prompt: "What answers a request?",
        points: 1,
        options: [
          { text: "A server", isCorrect: true },
          { text: "A browser", isCorrect: false },
        ],
      },
    ],
  });
  await academy.signInAsAdmin();
  await page.goto(lessonAddress(course, "quiz"));
  const questions = partHeader(page, "Quiz");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  const answered = (method: string) =>
    page.waitForResponse(
      (response) =>
        response.request().method() === method &&
        /\/v1\/quizzes\/[^/]+\/questions(\/|$)/u.test(response.url()),
      { timeout: 60_000 },
    );
  // Leaving can ask about the new question's boxes, which are not the point.
  const leaving = page.getByRole("dialog", { name: "Leave without saving?" });
  await page.addLocatorHandler(leaving, () =>
    leaving.getByRole("button", { name: /^Leave/u }).click(),
  );
  // Without a reload, which would read the list again anyway. The editor
  // covers the sidebar: its keys lead out to the next page.
  const inTheList = async (count: number) => {
    await page.getByRole("button", { name: "Edit lesson title" }).focus();
    await page.keyboard.press("Control+ArrowDown");
    await page.getByRole("link", { name: "Quizzes", exact: true }).click();
    await page
      .getByRole("list", { name: "Quizzes list" })
      .getByRole("button", { name: title, exact: true })
      .click();
    await expect(
      page.getByText("Questions", { exact: true }).locator("xpath=.."),
    ).toHaveText(`Questions${count}`);
    // Closed again, so that one Back leads to the editor.
    await page.getByRole("button", { name: "Close panel" }).click();
    await expect(page).toHaveURL(/\/quizzes$/u);
  };

  await expect(questions).toBeVisible({ timeout: 90_000 });
  const added = answered("POST");
  await page
    .getByRole("button", { name: "Single choice", exact: true })
    .click({ timeout: 90_000 });
  await added;
  // A step on the new question's own boxes can stand before the adding.
  await expect(async () => {
    if ((await undo.getAttribute("title")) !== "Undo: Add question")
      await undo.click({ timeout: 2_000 });
    await expect(undo).toHaveAttribute("title", "Undo: Add question", {
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  const taken = answered("DELETE");
  await undo.click();
  await taken;
  await inTheList(1);
  await page.goBack();
  await page.goBack();

  const back = answered("POST");
  await redo.click();
  await back;
  await inTheList(2);
});
