/**
 * The open lesson's card in the course's lesson list has its own Notes and
 * Quiz buttons and one "More" button; every other lesson lists its Notes and
 * Quiz in its More menu instead. The More menu holds the rest the lesson
 * offers: coding practice and the files to download. A learner opens each,
 * a lesson they cannot open has none of them, the menu works from the
 * keyboard and on a phone, and in a narrow list Notes and Quiz move into it.
 *
 * The course is free and given to the learner. Its lesson 2 has a quiz, one
 * practice question and two files; the paid course used for the lock has
 * the same on its locked lesson 3.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import {
  expect,
  lessonInList,
  openLesson,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

async function addToLesson(
  course: TestCourse,
  lessonNumber: number,
  extras: { quiz?: boolean; practice?: boolean; resources?: string[] },
) {
  const response = await fetch(`${CONTROL_URL}/lesson-extras`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[lessonNumber - 1]!.id,
      ...extras,
    }),
  });
  if (!response.ok) throw new Error(`Lesson extras: ${await response.text()}`);
}

const LESSON_EXTRAS = {
  quiz: true,
  practice: true,
  resources: ["Resource 1", "Resource 2"],
};

/** A course the learner has, whose lesson 2 holds a quiz, practice and files. */
async function courseWithMenu(academy: Academy) {
  const course = await academy.createCourse({ pricing: "free" });
  const learner = await academy.signedInLearner("menu_learner");
  await academy.giveCourse(learner, course);
  await addToLesson(course, 2, LESSON_EXTRAS);
  return course;
}

function quizButton(page: Page, lessonNumber: number) {
  return page.getByRole("button", {
    name: new RegExp(`^Quiz for lecture ${lessonNumber}: `, "u"),
  });
}

function notesButton(page: Page, lessonNumber: number) {
  return page.getByRole("button", {
    name: new RegExp(`^Notes for lecture ${lessonNumber}: `, "u"),
  });
}

/** Lesson notes, written and published as their owner would. */
async function writeLessonNotes(course: TestCourse, lessonNumber: number) {
  const response = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[lessonNumber - 1]!.id,
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Notes for this lesson." }],
          },
        ],
      },
      publish: true,
    }),
  });
  if (!response.ok) throw new Error(`Lesson notes: ${await response.text()}`);
}

function moreButton(page: Page, lessonNumber: number) {
  return page.getByRole("button", {
    name: new RegExp(`^More for Lesson ${lessonNumber}$`, "u"),
  });
}

test("a learner opens a lesson's quiz from its own button on the card", async ({
  page,
  academy,
}) => {
  const course = await courseWithMenu(academy);
  // Only the open lesson's card has its own Quiz button.
  await openLesson(page, course, 2);

  await quizButton(page, 2).click();

  await expect(page).toHaveURL(/view=quiz/u);
  await expect(page.getByText("2 + 2 = ?")).toBeVisible({ timeout: 60_000 });

  // While the quiz is open, its button is pressed, and the More menu does
  // not list it a second time.
  await expect(quizButton(page, 2)).toHaveAttribute("aria-pressed", "true");
  await moreButton(page, 2).click();
  await expect(
    page.getByRole("menuitem", { name: "Coding practice" }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Quiz" })).toHaveCount(0);
});

test("a learner opens a lesson's coding practice from its More menu", async ({
  page,
  academy,
}) => {
  const course = await courseWithMenu(academy);
  await openLesson(page, course, 1);

  await lessonInList(page, 2).hover();
  await moreButton(page, 2).click();
  await page.getByRole("menuitem", { name: "Coding practice" }).click();

  // The practice screen's code is built on first use by the dev server.
  await expect(page).toHaveURL(
    new RegExp(`/practice/${course.slug}/[^/]+`, "u"),
    { timeout: 60_000 },
  );
});

test("a resource download goes on after the menu closes", async ({
  page,
  academy,
}) => {
  const course = await courseWithMenu(academy);
  await openLesson(page, course, 1);

  // The link to the file arrives only when the test lets it.
  let releaseDownload = () => {};
  const downloadHeld = new Promise<void>((resolve) => {
    releaseDownload = resolve;
  });
  await page.route(/\/resources\/[^/]+\/download/u, async (route) => {
    await downloadHeld;
    await route.continue();
  });
  const asked = page.waitForRequest(/\/resources\/[^/]+\/download/u);

  await lessonInList(page, 2).hover();
  await moreButton(page, 2).click();
  await page.getByRole("menuitem", { name: /^Resources \(2\)/u }).click();
  const row = page.getByRole("menuitem", { name: "Download Resource 1" });
  await row.click();
  await asked;

  // Picking a file leaves the menu open, its row busy.
  await expect(row).toBeDisabled();

  // The learner closes the menu before the download has finished: reopened,
  // the file is still being fetched, so its row cannot be pressed again.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await lessonInList(page, 2).hover();
  await moreButton(page, 2).click();
  await page.getByRole("menuitem", { name: /^Resources \(2\)/u }).click();
  await expect(row).toBeDisabled();
  await expect(
    page.getByRole("status").filter({ hasText: "Downloading Resource 1" }),
  ).toBeAttached();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  releaseDownload();
  await lessonInList(page, 2).hover();
  await moreButton(page, 2).click();
  await page.getByRole("menuitem", { name: /^Resources \(2\)/u }).click();
  await expect(row).toBeEnabled();
  await expect(row).not.toContainText("Couldn't download");
  await expect(row).not.toContainText("Enroll in this course");
});

test("a resource that fails to download says so on its row", async ({
  page,
  academy,
}) => {
  const course = await courseWithMenu(academy);
  await openLesson(page, course, 1);

  await page.route(/\/resources\/[^/]+\/download/u, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        success: false,
        statusCode: 500,
        error: { code: "INTERNAL_SERVER_ERROR", message: "Download failed" },
      }),
    }),
  );

  await lessonInList(page, 2).hover();
  await moreButton(page, 2).click();
  await page.getByRole("menuitem", { name: /^Resources \(2\)/u }).click();
  const row = page.getByRole("menuitem", { name: "Download Resource 1" });
  await row.click();

  // The menu stays open, so the row says the download failed and can be
  // pressed again.
  await expect(row).toContainText("Couldn't download. Try again.");
  await expect(row).toBeEnabled();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "1 of 2 resources could not be downloaded." }),
  ).toBeAttached();
});

test("a lesson the learner cannot open has no More menu, only its lock", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.signedInLearner("menu_locked");
  await addToLesson(course, 3, LESSON_EXTRAS);
  await openLesson(page, course, 1);

  await expect(lessonInList(page, 3)).toHaveAccessibleName(/locked/u);
  await lessonInList(page, 3).hover();
  await expect(moreButton(page, 3)).toHaveCount(0);
});

test("a keyboard user reaches the lesson menu, opens it, moves in it and leaves with Escape", async ({
  page,
  academy,
}) => {
  const course = await courseWithMenu(academy);
  await openLesson(page, course, 1);

  const more = moreButton(page, 2);
  await more.focus();
  await page.keyboard.press("Enter");
  const practice = page.getByRole("menuitem", { name: "Coding practice" });
  await expect(practice).toBeVisible();

  // Opening from the keyboard lands on the first item (the quiz of a
  // lesson that is not open comes first); the arrow moves on.
  await expect(page.getByRole("menuitem", { name: "Quiz" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(practice).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(practice).toHaveCount(0);
  await expect(more).toBeFocused();
});

test("a learner sees and opens the More menu of a lesson that is not playing, without hovering it", async ({
  page,
  academy,
}) => {
  const course = await courseWithMenu(academy);
  await openLesson(page, course, 1);

  // The pointer is nowhere near the lesson list. The lesson is not the
  // open one, so its quiz is in its More menu, not a button on the card.
  await page.mouse.move(0, 0);
  await expect(quizButton(page, 2)).toHaveCount(0);
  await expect(moreButton(page, 2)).toBeVisible();
  await moreButton(page, 2).click();
  await expect(page.getByRole("menuitem", { name: "Quiz" })).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Coding practice" }),
  ).toBeVisible();
});

test("a lesson that is not open keeps its notes and quiz in its More menu, and opening one moves the buttons to it", async ({
  page,
  academy,
}) => {
  const course = await courseWithMenu(academy);
  await writeLessonNotes(course, 2);
  await openLesson(page, course, 1);

  // Lesson 2 is not open: no Notes or Quiz button on its card, even hovered.
  await lessonInList(page, 2).hover();
  await expect(notesButton(page, 2)).toHaveCount(0);
  await expect(quizButton(page, 2)).toHaveCount(0);

  await moreButton(page, 2).click();
  await expect(page.getByRole("menuitem", { name: "Notes" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Quiz" }).click();

  await expect(page).toHaveURL(/view=quiz/u);
  await expect(page.getByText("2 + 2 = ?")).toBeVisible({ timeout: 60_000 });

  // Lesson 2 is the open lesson now: its card has the buttons, Quiz pressed.
  await expect(notesButton(page, 2)).toBeVisible();
  await expect(quizButton(page, 2)).toHaveAttribute("aria-pressed", "true");
});

/**
 * Adds, as a plugin does from its own code, an action that draws its own
 * button on every lesson card: "Save for offline", which notes the lesson
 * it was pressed for. It goes through the page's own web-core and React,
 * found among the modules the dev server has sent.
 */
async function addPluginButton(page: Page) {
  await page.evaluate(async () => {
    const loaded = performance
      .getEntriesByType("resource")
      .map((entry) => entry.name);
    const reactUrl = loaded.find((name) =>
      /\/\.vite\/deps\/react\.js(\?|$)/u.test(name),
    );
    const webCoreUrl = loaded.find((name) =>
      /\/web-core\/src\/contributions\.ts(\?|$)/u.test(name),
    );
    if (!reactUrl || !webCoreUrl) {
      throw new Error("The page's React or web-core was not found");
    }
    type ReactModule = {
      createElement(type: string, props: object, child: string): unknown;
    };
    // The dev server hands React over as a CommonJS module's default.
    const reactModule = (await import(/* @vite-ignore */ reactUrl)) as {
      default?: ReactModule;
    } & Partial<ReactModule>;
    const React = (reactModule.default ?? reactModule) as ReactModule;
    const webCore = (await import(/* @vite-ignore */ webCoreUrl)) as {
      registerLessonCardAction(contribution: object): () => void;
    };
    webCore.registerLessonCardAction({
      id: "save-offline",
      component: (props: { lessonNumber: number; actionClassName: string }) =>
        React.createElement(
          "button",
          {
            type: "button",
            "aria-label": "Save for offline",
            className: props.actionClassName,
            onClick: () => {
              (window as unknown as { savedOffline?: number }).savedOffline =
                props.lessonNumber;
            },
          },
          "↓",
        ),
    });
  });
}

test("a plugin's own button is a row of the More menu, not a button beside it", async ({
  page,
  academy,
}) => {
  const course = await courseWithMenu(academy);
  await openLesson(page, course, 1);
  await expect(moreButton(page, 2)).toBeVisible();
  await addPluginButton(page);

  const card = lessonInList(page, 2).locator("..");
  await expect(
    card.getByRole("button", { name: "Save for offline" }),
  ).toHaveCount(0);

  await moreButton(page, 2).click();
  await page.getByRole("menuitem", { name: "Save for offline" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { savedOffline?: number }).savedOffline,
      ),
    )
    .toBe(2);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("a learner opens a lesson's coding practice from the More menu in the lessons sheet", async ({
    page,
    academy,
  }) => {
    const course = await courseWithMenu(academy);
    await openLesson(page, course, 1);

    await page
      .getByRole("button", { name: /lessons/iu })
      .first()
      .click();
    await moreButton(page, 2).click();
    // The menu is above the sheet: its item can be pressed.
    await page.getByRole("menuitem", { name: "Coding practice" }).click();

    await expect(page).toHaveURL(
      new RegExp(`/practice/${course.slug}/[^/]+`, "u"),
      { timeout: 60_000 },
    );
  });
});

test.describe("in a narrow lesson list", () => {
  // A phone this narrow leaves the lessons sheet's list under 330px.
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true });

  test("a learner opens a lesson's quiz from the More menu, where it moved for lack of room", async ({
    page,
    academy,
  }) => {
    const course = await courseWithMenu(academy);
    await openLesson(page, course, 1);

    await page
      .getByRole("button", { name: /lessons/iu })
      .first()
      .click();
    await expect(moreButton(page, 2)).toBeVisible();
    await expect(quizButton(page, 2)).toBeHidden();
    await moreButton(page, 2).click();
    await page.getByRole("menuitem", { name: "Quiz" }).click();

    await expect(page).toHaveURL(/view=quiz/u);
    await expect(page.getByText("2 + 2 = ?")).toBeVisible({ timeout: 60_000 });
  });
});
