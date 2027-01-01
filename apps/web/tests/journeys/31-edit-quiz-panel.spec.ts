/**
 * The "Edit quiz" panel over a note on the Edit lesson page. It closes to a
 * slim tab on the right edge without ending the editing: the note behind
 * can be used, and the tab opens the same quiz again, where it was left.
 * Its left edge has a grip that widens it from the keyboard; the width is
 * remembered, and however wide it was made, it never covers "Lesson parts",
 * even after the window is made narrower.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import { expect, test, type Academy, type TestCourse } from "./support/test";

const QUESTION = "What does a server do?";
const QUIZ_TITLE = "Servers in one question";
const PROMPT = "Who answers a request?";

/** A published one-question quiz inside lesson 1's note, in an idea. */
async function seed(academy: Academy) {
  const course = await academy.createCourse();
  const lesson = course.lessons[0]!;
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
  return course;
}

/** The lesson's Notes on the Edit lesson page, and its quiz in the panel. */
async function openEditQuiz(page: Page) {
  const notes = page.getByRole("textbox", { name: "Lesson notes" });
  await expect(notes).toBeVisible({ timeout: 90_000 });
  await notes.getByText(QUESTION).first().click();
  await page.getByRole("button", { name: "Edit quiz here" }).first().click();
  const panel = page.getByRole("dialog", { name: "Edit quiz" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("textbox", { name: "Quiz title" })).toHaveValue(
    QUIZ_TITLE,
    { timeout: 60_000 },
  );
  return { notes, panel };
}

function notesAddress(course: TestCourse) {
  return `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=notes`;
}

test("the Edit quiz panel closes to a side tab and reopens with the same quiz", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await seed(academy);
  await page.goto(notesAddress(course));
  const { notes, panel } = await openEditQuiz(page);

  // A question open for editing: closing the panel must not end it.
  await panel.getByRole("button", { name: PROMPT }).click({ timeout: 60_000 });
  await expect(
    panel.getByRole("textbox", { name: "Question prompt" }),
  ).toBeVisible();

  await panel.getByRole("button", { name: "Close panel" }).click();
  await expect(panel).toBeHidden();
  const tab = page.getByRole("button", { name: "Open Edit quiz" });
  await expect(tab).toBeFocused();

  // The tab brings back the same quiz, the question still open.
  await tab.click();
  const reopened = page.getByRole("dialog", { name: "Edit quiz" });
  await expect(reopened).toBeVisible();
  await expect(
    reopened.getByRole("textbox", { name: "Quiz title" }),
  ).toHaveValue(QUIZ_TITLE);
  await expect(
    reopened.getByRole("textbox", { name: "Question prompt" }),
  ).toBeVisible();
  await expect(tab).toBeHidden();

  // While it is closed, the note behind can be used, and that does not
  // close the question left open in the panel.
  await reopened.getByRole("button", { name: "Close panel" }).click();
  await expect(reopened).toBeHidden();
  await notes.getByText("It answers requests.").click();
  await tab.click();
  await expect(reopened).toBeVisible();
  await expect(
    reopened.getByRole("textbox", { name: "Quiz title" }),
  ).toHaveValue(QUIZ_TITLE);
  await expect(
    reopened.getByRole("textbox", { name: "Question prompt" }),
  ).toBeVisible();

  // Done still ends the editing, and no tab is left behind.
  await reopened.getByRole("button", { name: "Done", exact: true }).click();
  await expect(reopened).toBeHidden();
  await expect(tab).toBeHidden();
});

test("the Edit quiz panel grows with the keyboard and never covers Lesson parts", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await seed(academy);
  await page.goto(notesAddress(course));
  const { panel } = await openEditQuiz(page);

  const grip = panel.getByRole("separator", { name: "Resize Edit quiz panel" });
  const before = Number(await grip.getAttribute("aria-valuenow"));
  await grip.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(grip).toHaveAttribute("aria-valuenow", String(before + 16));
  await page.keyboard.press("ArrowRight");
  await expect(grip).toHaveAttribute("aria-valuenow", String(before));

  // As wide as it goes, then a narrower window and a reload: the width
  // kept is cut to the room there is now.
  await page.keyboard.press("End");
  await expect(grip).toHaveAttribute(
    "aria-valuenow",
    String(Number(await grip.getAttribute("aria-valuemax"))),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  // Measured before the panel opens: an open dialog hides the page behind
  // it from the accessibility tree.
  const parts = page.getByRole("navigation", { name: "Lesson parts" });
  await expect(parts).toBeVisible({ timeout: 90_000 });
  const partsBox = await parts.boundingBox();
  const { panel: again } = await openEditQuiz(page);
  // Once it has finished sliding in.
  await expect
    .poll(async () => (await again.boundingBox())?.x ?? Infinity)
    .toBeLessThan(1280 - 768 + 1);
  const panelBox = await again.boundingBox();
  expect(partsBox).not.toBeNull();
  expect(panelBox).not.toBeNull();
  expect(panelBox!.x).toBeGreaterThanOrEqual(partsBox!.x + partsBox!.width);
  // It was made as wide as it goes: it still reaches the parts' edge.
  expect(panelBox!.width).toBeGreaterThan(
    1280 - (partsBox!.x + partsBox!.width) - 1,
  );
});

test("leaving Notes ends a closed Edit quiz panel, so a change made in the Quiz part survives", async ({
  page,
  academy,
}) => {
  test.setTimeout(480_000);
  const NEW_PROMPT = "Who answers a request first?";
  const course = await seed(academy);
  await page.goto(notesAddress(course));
  const { panel } = await openEditQuiz(page);

  // A question open in the panel, then the panel tucked into its side tab.
  await panel.getByRole("button", { name: PROMPT }).click({ timeout: 60_000 });
  await expect(
    panel.getByRole("textbox", { name: "Question prompt" }),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Close panel" }).click();
  await expect(panel).toBeHidden();
  const tab = page.getByRole("button", { name: "Open Edit quiz" });
  await expect(tab).toBeVisible();

  // On the Quiz part the tab is gone: it belongs to Notes alone.
  const parts = page.getByRole("navigation", { name: "Lesson parts" });
  await parts.getByRole("button", { name: /^Quiz/u }).click();
  await expect(tab).toBeHidden();

  // The same question is changed there.
  await page
    .getByRole("button", { name: new RegExp(QUIZ_TITLE, "u") })
    .first()
    .click({ timeout: 90_000 });
  await page.getByRole("button", { name: PROMPT }).click({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Question prompt" }).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(NEW_PROMPT);
  await page.getByRole("button", { name: "Done editing question" }).click();
  await expect(page.getByRole("button", { name: NEW_PROMPT })).toBeVisible();

  // Back on Notes: no tab was left behind, and the quiz opens with the change.
  await parts.getByRole("button", { name: /^Notes/u }).click();
  const notes = page.getByRole("textbox", { name: "Lesson notes" });
  await expect(notes).toBeVisible({ timeout: 90_000 });
  await expect(tab).toBeHidden();
  await notes.getByText(QUESTION).first().click();
  await page.getByRole("button", { name: "Edit quiz here" }).first().click();
  const reopened = page.getByRole("dialog", { name: "Edit quiz" });
  await expect(reopened).toBeVisible();
  await expect(reopened.getByRole("button", { name: NEW_PROMPT })).toBeVisible({
    timeout: 60_000,
  });
  await expect(reopened.getByRole("button", { name: PROMPT })).toHaveCount(0);
  await reopened.getByRole("button", { name: "Done", exact: true }).click();
  await expect(reopened).toBeHidden();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status", { name: "Save state" })).toHaveText(
    "Saved",
  );

  // And it is still the change after a reload.
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=quiz`,
  );
  await page
    .getByRole("button", { name: new RegExp(QUIZ_TITLE, "u") })
    .first()
    .click({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: NEW_PROMPT })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole("button", { name: PROMPT })).toHaveCount(0);
});
