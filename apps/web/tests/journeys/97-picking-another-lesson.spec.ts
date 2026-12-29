/**
 * Picking lessons in the lesson list, one right after the other. The lesson
 * picked last is the one that opens, plays and is marked in the list, also
 * when the answer for the one picked before it arrives later.
 */
import type { Page } from "@playwright/test";

import {
  expect,
  expectVideoToPlay,
  lessonInList,
  openLesson,
  test,
  type TestCourse,
} from "./support/test";

/** Lesson N is the page's lesson, and the only one the list marks as open. */
async function expectLessonOpen(
  page: Page,
  course: TestCourse,
  lessonNumber: number,
) {
  await expect(page).toHaveURL(
    new RegExp(`/learn/${course.slug}/lecture-${lessonNumber}$`, "u"),
  );
  for (const number of [1, 2, 3]) {
    const row = expect(lessonInList(page, number));
    if (number === lessonNumber) {
      await row.toHaveAccessibleName(/\bnow playing\b/u);
    } else {
      await row.not.toHaveAccessibleName(/\bnow playing\b/u);
    }
  }
}

/** The answer that starts lesson N's video comes 3 seconds late. */
async function delayStartOf(page: Page, lessonNumber: number) {
  await page.route(
    new RegExp(`/lessons/${lessonNumber}/playback-bootstrap`, "u"),
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      await route.continue().catch(() => undefined);
    },
  );
}

test("a learner who picks a lesson and at once another one gets the second, and Back returns to the one before", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("picker");
  await academy.giveCourse(learner, course);
  await delayStartOf(page, 3);
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  await lessonInList(page, 3).click();
  await lessonInList(page, 2).click();
  await expectLessonOpen(page, course, 2);

  // It plays by itself to its end, 12 seconds, past the late answer for the
  // lesson picked first; only then does lesson 3 follow.
  await expect(lessonInList(page, 2)).toHaveAccessibleName(/\bcompleted\b/u, {
    timeout: 45_000,
  });
  await expectLessonOpen(page, course, 3);

  await lessonInList(page, 2).click();
  await expect(page).toHaveURL(
    new RegExp(`/learn/${course.slug}/lecture-2$`, "u"),
  );
  await page.goBack();
  await expectLessonOpen(page, course, 3);
});

test("Back or another click in the same moment as a pick counts, not the pick", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("quick_picker");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  await lessonInList(page, 2).click();
  await expectLessonOpen(page, course, 2);

  // Two clicks of a mouse are too far apart: both in one turn of the page.
  await lessonInList(page, 3).evaluate((row: HTMLElement) => {
    row.click();
    return Promise.resolve().then(() => window.history.back());
  });
  await expectLessonOpen(page, course, 1);

  const row = await lessonInList(page, 3).elementHandle();
  await page
    .getByRole("link", { name: "Home", exact: true })
    .first()
    .evaluate((link: HTMLElement, picked) => {
      (picked as HTMLElement).click();
      return Promise.resolve().then(() => link.click());
    }, row);
  await expect(page).toHaveURL((url) => url.pathname === "/");
  await expect(
    page.getByRole("complementary", { name: "Course curriculum" }),
  ).toBeHidden();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("a lesson picked in the lessons sheet opens and plays, and the sheet closes", async ({
    page,
    academy,
  }) => {
    const course = await academy.createCourse();
    const learner = await academy.signedInLearner("picker_phone");
    await academy.giveCourse(learner, course);
    await openLesson(page, course, 1);
    await expectVideoToPlay(page);

    await page
      .getByRole("button", { name: /lessons/iu })
      .first()
      .click();
    await lessonInList(page, 2).tap();

    await expect(page).toHaveURL(
      new RegExp(`/learn/${course.slug}/lecture-2$`, "u"),
    );
    await expect(lessonInList(page, 2)).toBeHidden();
    // It plays to its end by itself, 12 seconds, and lesson 3 follows.
    await expect(page).toHaveURL(
      new RegExp(`/learn/${course.slug}/lecture-3$`, "u"),
      { timeout: 45_000 },
    );
  });
});
