/**
 * A lesson left paused is come back to hours later, often after a release.
 * The page asks for files that are gone, and used to reload: the lesson came
 * back through a black screen. A lesson that was left, and anything typed,
 * now stays as it is.
 *
 * A lesson opened and not played yet (from a mention, say) stays too. The
 * build that had to wait is taken once the small player is closed.
 *
 * As in 72, the page dispatches what the browser reports for a missing file.
 */
import type { Page } from "@playwright/test";

import { PORTS } from "./support/ports";
import {
  expect,
  expectVideoToPlay,
  openCoursePage,
  openLesson,
  test,
} from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

type Marked = Window & { sameDocument?: boolean };

/** Marks the document, then reports a file the deploy took away. */
function loseAFile(page: Page) {
  return page.evaluate(() => {
    (window as Marked).sameDocument = true;
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  });
}

const isSameDocument = (page: Page) =>
  page.evaluate(() => (window as Marked).sameDocument === true);

/** Puts the tab out of sight, or back, as switching apps does. */
function setOutOfSight(page: Page, hidden: boolean) {
  return page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (value ? "hidden" : "visible"),
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

const videoTime = (page: Page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll("video")].find(
        (element) => element.currentSrc !== "",
      )?.currentTime ?? -1,
  );

test("a paused lesson that was left is not reloaded, and plays on from there", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const leftAt = await videoTime(page);

  await setOutOfSight(page, true);
  await setOutOfSight(page, false);
  await loseAFile(page);
  // Long enough for a reload that was asked for to have left the page.
  await page.waitForTimeout(2_000);

  expect(await isSameDocument(page)).toBe(true);
  expect(await videoTime(page)).toBe(leftAt);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => videoTime(page)).toBeGreaterThan(leftAt + 1);
});

test("a lesson opened and not yet played is not reloaded", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("mentioned");
  await academy.giveCourse(learner, course);
  const lessonId = course.lessons[0]!.id;
  const created = await page.request.post(
    `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
    {
      data: {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: "Come and see this",
      },
    },
  );
  expect(created.ok(), await created.text()).toBe(true);
  const { data } = (await created.json()) as { data: { id: string } };

  // The link a mention carries: the lesson opens and waits, paused.
  await page.goto(
    `/learn/${course.slug}?lessonId=${lessonId}&thread=${data.id}&focus=comment`,
  );
  await expect(
    page.getByRole("button", { name: /elapsed of 0:12/u }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();

  await loseAFile(page);
  await page.waitForTimeout(2_000);

  expect(await isSameDocument(page)).toBe(true);
});

test("a comment being written is not lost to a release", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("writer");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  const editor = page.getByRole("textbox", { name: "Write a comment" });
  await editor.click();
  await page.keyboard.type("Half a sentence");

  await loseAFile(page);
  await page.waitForTimeout(2_000);

  expect(await isSameDocument(page)).toBe(true);
  await expect(editor).toContainText("Half a sentence");
});

test("the new build is taken once the small player is closed", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("updater");
  await academy.giveCourse(learner, course);
  await openCoursePage(page, course);
  await page.getByRole("button", { name: "Start Learning" }).first().click();
  await expect(
    page.getByRole("button", { name: /elapsed of 0:12/u }),
  ).toBeVisible();
  // Most releases are first noticed while a lesson plays.
  await page.evaluate(async () => {
    const lesson = [...document.querySelectorAll("video")].find(
      (video) => video.currentSrc && !video.dataset.playerStandby,
    );
    await lesson!.play();
  });
  // Never cut off: the build waits.
  await loseAFile(page);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Minimize" }).click();
  const small = page.locator("[data-learning-mini-player]");
  await expect(small).toBeVisible();
  expect(await isSameDocument(page)).toBe(true);

  const reloaded = page.waitForEvent("load");
  await small.hover();
  await small.getByRole("button", { name: "Close", exact: true }).click();

  await reloaded;
  expect(await isSameDocument(page)).toBe(false);
});
