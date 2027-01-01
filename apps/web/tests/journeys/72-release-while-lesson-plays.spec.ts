/**
 * A deploy removes the files an open tab knows about. The page also fetches
 * some of them ahead of need, so one going missing reloaded the page in the
 * middle of a lesson, and the lesson came back paused. A playing lesson is
 * now left alone; a paused one still reloads into the new build. Where the
 * page does reload itself under a playing lesson, the lesson goes on.
 *
 * Here the page dispatches what the browser reports for a missing file, or
 * is answered 404 for one. For a missing route file React Router reloads a
 * built site; the dev server these tests run throws instead, which fails the
 * test as an error nobody caught.
 */
import type { Page } from "@playwright/test";

import {
  expect,
  expectVideoToPlay,
  openLesson,
  pauseVideo,
  test,
} from "./support/test";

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

/** Where the playing lesson video is, or -1 when it is not playing. */
const playingAt = (page: Page) =>
  page.evaluate(() => {
    const video = [...document.querySelectorAll("video")].find(
      (element) => element.currentSrc !== "",
    );
    return video && !video.paused ? video.currentTime : -1;
  });

test("a release does not reload the page under a lesson that is playing", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  const before = await playingAt(page);
  await loseAFile(page);

  await expect.poll(() => playingAt(page)).toBeGreaterThan(before + 2);
  expect(await isSameDocument(page)).toBe(true);
});

test("a release reloads the page when the lesson is paused", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect.poll(() => playingAt(page)).toBe(-1);

  const reloaded = page.waitForEvent("load");
  await loseAFile(page);

  await reloaded;
  expect(await isSameDocument(page)).toBe(false);
});

test("getting Settings ready ahead of time does not reload a playing lesson when its file is gone", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  let asked = 0;
  await page.route(/settings-marker/u, (route) => {
    asked += 1;
    return route.fulfill({ status: 404 });
  });
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  const before = await playingAt(page);
  await page.evaluate(() => {
    (window as Marked).sameDocument = true;
  });
  // The page gets Settings ready by itself once it is idle.
  await expect.poll(() => asked).toBeGreaterThan(0);

  await expect.poll(() => playingAt(page)).toBeGreaterThan(before + 2);
  expect(await isSameDocument(page)).toBe(true);
});

/** The page has started the lesson again, or asks for the tap to do so. */
async function expectLessonToGoOn(page: Page, from: number) {
  const tapToPlay = page.getByRole("button", {
    name: "Tap to play",
    exact: true,
  });
  await expect
    .poll(async () => (await tapToPlay.isVisible()) || (await playingAt(page)))
    .not.toBe(-1);
  if (await tapToPlay.isVisible()) await tapToPlay.click();
  await expect.poll(() => playingAt(page)).toBeGreaterThan(from - 1);
}

test("a playing lesson goes on after the page reloads itself, once", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 4);

  // What the router does when a page's file is gone.
  const before = await playingAt(page);
  const reloaded = page.waitForEvent("load");
  await page.evaluate(() => {
    setTimeout(() => window.location.reload(), 0);
  });
  await reloaded;
  await expectLessonToGoOn(page, before);

  // The learner's own reload leaves the lesson paused, as ever.
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.waitForTimeout(2_000);
  expect(await playingAt(page)).toBe(-1);
});

test("a playing lesson goes on after a lost file took the whole page down", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("loser"), course);
  const editorFile = /\/DiscussionEditorImpl\.tsx/u;
  await page.route(editorFile, (route) => route.fulfill({ status: 404 }));
  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 4);

  const before = await playingAt(page);
  const reloaded = page.waitForEvent("load");
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  await reloaded;

  await expectLessonToGoOn(page, before);
});

test("a reload the learner cancelled does not start the lesson after their own", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  // Something on the page is not saved, and the learner stays for it.
  const warned = page.waitForEvent("dialog");
  await page.evaluate(() => {
    window.addEventListener("beforeunload", (event) => event.preventDefault(), {
      once: true,
    });
    setTimeout(() => window.location.reload(), 0);
  });
  const warning = await warned;
  expect(warning.type()).toBe("beforeunload");
  await warning.dismiss();
  expect(await playingAt(page)).toBeGreaterThan(0);

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.waitForTimeout(2_000);
  expect(await playingAt(page)).toBe(-1);
});

test("a paused lesson stays paused after the page reloads itself", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  await pauseVideo(page);

  const reloaded = page.waitForEvent("load");
  await loseAFile(page);
  await reloaded;

  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.waitForTimeout(2_000);
  expect(await playingAt(page)).toBe(-1);
});
