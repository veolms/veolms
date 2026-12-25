/**
 * The Quiz part of a lesson, at its edges.
 *
 * A lesson with no quiz yet: the first thing an author does is press a
 * question type under "Add a question". The quiz is made by that first touch,
 * and the question must survive it: it stays on the page and the quiz counts it.
 *
 * Taking a quiz off a lesson drops what was changed on the quiz and not yet
 * saved. The question says so before it happens, and Cancel changes nothing.
 */
import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

const QUIZ_TITLE = "Streams in one question";
const NEW_TITLE = "Streams, renamed before it left";
const PROMPT = "What does a readable stream give you?";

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

test("questions AI writes on a lesson with no quiz are kept as a hidden draft", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  const lesson = course.lessons[1]!;
  await academy.signInAsAdmin();
  // A stand-in for the AI: its answer, a moment after it was asked.
  await page.route("**/v1/ai/availability", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: { available: true, enabled: true, reason: null, model: "test" },
      },
    }),
  );
  await page.route("**/quiz-ai", async (route) => {
    await new Promise((done) => setTimeout(done, 3_000));
    await route.fulfill({
      contentType: "application/x-ndjson",
      body: `${JSON.stringify({
        type: "done",
        title: "Streams",
        summary: "One question on streams.",
        questions: [
          {
            questionType: "single_choice",
            prompt: PROMPT,
            points: 1,
            options: [
              { text: "Data in chunks", isCorrect: true },
              { text: "The whole file at once", isCorrect: false },
            ],
          },
        ],
      })}\n`,
    });
  });
  const quizUrl = `/courses/${course.id}/edit/lessons/${lesson.id}?part=quiz`;
  await page.goto(quizUrl);
  await page
    .getByRole("button", { name: "Write questions with AI" })
    .click({ timeout: 90_000 });
  await page.getByRole("button", { name: /^Write \d+ questions$/u }).click();
  await expect(page.getByText("They are saved as a draft;")).toBeVisible({
    timeout: 60_000,
  });
  const saveState = page.getByRole("status", { name: "Save state" });
  await expect(saveState).toHaveText("Saved");

  await page.reload();
  await expect(page.getByRole("button", { name: PROMPT })).toBeVisible({
    timeout: 60_000,
  });

  // On the lesson, and hidden: learners get nothing before it is published.
  const read = await page.request.get(
    `${API}/courses/${course.id}/quiz-assignments`,
  );
  const { data } = (await read.json()) as {
    data: { lessonId: string; quizId: string }[];
  };
  const kept = data.find((row) => row.lessonId === lesson.id);
  expect(kept).toBeTruthy();
  const quiz = await page.request.get(`${API}/quizzes/${kept!.quizId}`);
  expect(
    ((await quiz.json()) as { data: { status: string } }).data.status,
  ).toBe("draft");
});

test("the header does not say Saved while a typed question is on no lesson", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[1]!.id}?part=quiz`,
  );
  await page
    .getByRole("button", { name: "Single choice", exact: true })
    .click({ timeout: 90_000 });
  await expect(page.getByText("1 question", { exact: true })).toBeVisible({
    timeout: 60_000,
  });
  const saveState = page.getByRole("status", { name: "Save state" });
  await expect(saveState).toHaveText("Not saved yet");

  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(saveState).toHaveText("Saved", { timeout: 60_000 });
});

test("taking a quiz off a lesson warns that unsaved changes to it are lost", async ({
  page,
  academy,
}) => {
  // The editor is built on first use.
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.createQuiz(course, 2, {
    title: QUIZ_TITLE,
    questions: [
      {
        questionType: "single_choice",
        prompt: PROMPT,
        points: 1,
        options: [
          { text: "Data in chunks", isCorrect: true },
          { text: "The whole file at once", isCorrect: false },
        ],
      },
    ],
  });
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[1]!.id}?part=quiz`,
  );
  const quizTitle = page.getByRole("textbox", { name: "Quiz title" });
  await expect(async () => {
    if (!(await quizTitle.isVisible()))
      await page
        .getByRole("button", { name: new RegExp(QUIZ_TITLE, "u") })
        .first()
        .click({ timeout: 2_000 });
    await expect(quizTitle).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: PROMPT })).toBeVisible({
    timeout: 60_000,
  });

  await quizTitle.fill(NEW_TITLE);
  await page
    .getByRole("button", { name: "Take quiz off this lesson", exact: true })
    .click();
  // The quiz keeps its old title: the question says the change goes.
  const ask = page.getByRole("dialog").last();
  await expect(
    ask.getByText("Unsaved changes to this quiz will be lost."),
  ).toBeVisible();
  await ask.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(ask).toBeHidden();
  // Cancel keeps the quiz on the lesson and the new title in the box.
  await expect(quizTitle).toHaveValue(NEW_TITLE);
});

test("changing a question on the page keeps the stars it was given", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  const { quizId } = await academy.createQuiz(course, 2, {
    title: QUIZ_TITLE,
    questions: [
      {
        questionType: "single_choice",
        prompt: PROMPT,
        points: 1,
        importance: 4,
        options: [
          { text: "Data in chunks", isCorrect: true },
          { text: "The whole file at once", isCorrect: false },
        ],
      },
    ],
  });
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[1]!.id}?part=quiz`,
  );
  await page.getByRole("button", { name: PROMPT }).click({ timeout: 90_000 });
  const prompt = page.getByRole("textbox", { name: "Question prompt" });
  await prompt.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("What does a readable stream hand you?");
  await page.getByRole("button", { name: "Done editing question" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status", { name: "Save state" })).toHaveText(
    "Saved",
    { timeout: 60_000 },
  );

  // The question was not touched in any way that has to do with its stars.
  const read = await page.request.get(`${API}/quizzes/${quizId}`);
  const body = (await read.json()) as {
    data: {
      editableVersion: {
        questions: { prompt: string; importance: number | null }[];
      } | null;
    };
  };
  const changed = body.data.editableVersion?.questions.find((question) =>
    question.prompt.startsWith("What does a readable stream hand"),
  );
  expect(changed?.importance).toBe(4);
});

test("a quiz title cleared and left puts the name back and says why", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.createQuiz(course, 2, {
    title: QUIZ_TITLE,
    questions: [
      {
        questionType: "single_choice",
        prompt: PROMPT,
        points: 1,
        options: [
          { text: "Data in chunks", isCorrect: true },
          { text: "The whole file at once", isCorrect: false },
        ],
      },
    ],
  });
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[1]!.id}?part=quiz`,
  );
  const title = page.getByRole("textbox", { name: "Quiz title" });
  await expect(title).toHaveValue(QUIZ_TITLE, { timeout: 90_000 });
  await title.fill("");
  await title.press("Tab");
  await expect(title).toHaveValue(QUIZ_TITLE);
  await expect(page.getByText("A name can't be empty.")).toBeVisible();
});
