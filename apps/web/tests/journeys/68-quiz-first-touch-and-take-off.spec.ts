/**
 * The Quiz part of a lesson, at its edges.
 *
 * A lesson with no quiz yet: the first thing an author does is press a
 * question type under "Add a question". The quiz is made by that first touch,
 * and the question must survive it: it stays on the page and the quiz counts it.
 * Left before "Save as draft" or "Publish", that quiz is on no lesson yet: what
 * was typed is there again on return, in the same quiz. A quiz deleted since
 * stays deleted.
 *
 * Taking a quiz off a lesson drops what was changed on the quiz and not yet
 * saved. The question says so before it happens, and Cancel changes nothing.
 */
import type { Quiz } from "@veolms/contracts";
import type { Page } from "@playwright/test";

import { storedDrafts } from "./support/kept-work";
import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

const QUIZ_TITLE = "Streams in one question";
const NEW_TITLE = "Streams, renamed before it left";
const PROMPT = "What does a readable stream give you?";
const TYPED = "Which event says a readable stream has no more data?";

/**
 * Adds a first question to a lesson with no quiz, types its prompt, and waits
 * for both to be where they end up: the question on the server, the typing
 * kept in the browser. Gives back the id of the quiz that was made.
 */
async function typeFirstQuestion(page: Page, lessonId: string) {
  const added = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/v1\/quizzes\/[^/]+\/questions$/u.test(response.url()),
    { timeout: 90_000 },
  );
  await page
    .getByRole("button", { name: "Single choice", exact: true })
    .click({ timeout: 90_000 });
  const { data } = (await (await added).json()) as { data: Quiz };
  const prompt = page.getByRole("textbox", { name: "Question prompt" });
  await prompt.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(TYPED);
  await expect
    .poll(() =>
      storedDrafts(
        page,
        lessonId,
        `quiz:${data.id}.question:${data.editableVersion!.questions[0]!.id}`,
      ),
    )
    .toContainEqual(expect.stringContaining(TYPED));
  return data.id;
}

/** How many quizzes this page asks the server to make. */
function countNewQuizzes(page: Page) {
  const made = { count: 0 };
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/v1\/quizzes$/u.test(request.url()))
      made.count += 1;
  });
  return made;
}

test("a question typed before the quiz is saved to the lesson is there on return", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const lessonId = course.lessons[1]!.id;
  const made = countNewQuizzes(page);
  // The leave box is answered "Leave".
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}?part=quiz`);
  const quizId = await typeFirstQuestion(page, lessonId);
  await page.reload();

  const typed = page.getByText(TYPED).first();
  await expect(typed).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/was deleted/u)).toHaveCount(0);

  // A read of the quiz that fails throws nothing away.
  const quizRead = new RegExp(`/v1/quizzes/${quizId}$`, "u");
  await page.route(quizRead, (route) =>
    route.fulfill({ status: 500, json: {} }),
  );
  await page.reload();
  const failed = page
    .getByRole("alert")
    .filter({ hasText: "The quizzes could not be loaded" });
  await expect(failed).toBeVisible({ timeout: 90_000 });
  await page.unroute(quizRead);
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(typed).toBeVisible({ timeout: 60_000 });

  // The lesson gets the quiz only when the teacher saves it there.
  const read = async () => {
    const response = await page.request.get(`${API}/quizzes/${quizId}`);
    const body = (await response.json()) as { data: Quiz };
    return body.data;
  };
  expect((await read()).assignments).toEqual([]);
  await page.getByRole("button", { name: "Keep", exact: true }).click();
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect
    .poll(async () => (await read()).assignments.map((item) => item.lessonId), {
      timeout: 60_000,
    })
    .toEqual([lessonId]);
  expect(made.count).toBe(1);
});

test("a first quiz kept with Save at the top is there on return", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const lessonId = course.lessons[1]!.id;
  await page.goto(`/courses/${course.id}/edit/lessons/${lessonId}?part=quiz`);
  await typeFirstQuestion(page, lessonId);
  await page.getByRole("button", { name: /^Save( ·| \d|$)/u }).click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible({
    timeout: 60_000,
  });
  await page.reload();
  await expect(page.getByText(TYPED).first()).toBeVisible({ timeout: 90_000 });
});

test("a quiz deleted before it got to its lesson does not come back", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const lessonId = course.lessons[1]!.id;
  const quizUrl = `/courses/${course.id}/edit/lessons/${lessonId}?part=quiz`;
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(quizUrl);
  const quizId = await typeFirstQuestion(page, lessonId);

  // Deleted elsewhere while this page is not open.
  await page.goto("about:blank");
  const deleted = await page.request.delete(`${API}/quizzes/${quizId}`);
  expect(deleted.ok()).toBe(true);
  await page.goto(quizUrl);

  await expect(
    page.getByText(
      "Question 1 was deleted, so your unsaved changes to it can't be restored.",
    ),
  ).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(TYPED)).toHaveCount(0);
});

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
