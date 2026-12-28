/**
 * A deploy removes the files an open tab knows about. The page also fetches
 * some of them ahead of need, so one going missing reloaded the page in the
 * middle of a lesson, and the lesson came back paused. A playing lesson is
 * now left alone; a paused one still reloads into the new build.
 *
 * Here the page dispatches what the browser reports for a missing file, or
 * is answered 404 for one. For a missing route file React Router reloads a
 * built site; the dev server these tests run throws instead, which fails the
 * test as an error nobody caught.
 */
import type { Page } from "@playwright/test";

import { expect, expectVideoToPlay, openLesson, test } from "./support/test";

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
