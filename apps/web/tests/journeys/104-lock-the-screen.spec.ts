/**
 * The lock on a phone held sideways: one tap keeps stray touches, keys and
 * Back from a playing lesson, "Unlock" gives everything back, and a phone
 * that leaves full screen by itself is never left locked.
 */
import type { Page } from "@playwright/test";

import { expect, expectVideoToPlay, openLesson, test } from "./support/test";

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

const video = (page: Page) =>
  page.evaluate(() => {
    // The next lesson's video waits beside the one that plays.
    const videos = [...document.querySelectorAll("video")].filter(
      (candidate) => candidate.currentSrc !== "",
    );
    const element = videos.find((one) => !one.paused) ?? videos[0]!;
    return {
      playing: !element.paused && !element.ended,
      seconds: element.currentTime,
      volume: element.volume,
    };
  });
const isFullscreen = (page: Page) =>
  page.evaluate(() => document.fullscreenElement !== null);

async function swipe(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, point?: { x: number; y: number }) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints: point ? [{ ...point, id: 1 }] : [],
    });
  await send("touchStart", from);
  for (let step = 1; step <= 8; step += 1) {
    await send("touchMove", {
      x: from.x + ((to.x - from.x) * step) / 8,
      y: from.y + ((to.y - from.y) * step) / 8,
    });
  }
  await send("touchEnd");
  await cdp.detach();
}

/** The lesson plays full screen and the phone is turned sideways. */
async function watchSideways(page: Page) {
  await expectVideoToPlay(page);
  const fullscreen = page.getByRole("button", {
    name: "Toggle fullscreen",
    exact: true,
  });
  await expect(async () => {
    if ((await fullscreen.count()) === 0) await tapPicture(page);
    await fullscreen.tap({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expect.poll(() => isFullscreen(page)).toBe(true);
  await page.setViewportSize({ width: 844, height: 390 });
}

const tapPicture = (page: Page) =>
  page
    .getByRole("button", {
      name: "Play or pause video; tap to show controls",
    })
    .tap({ timeout: 1_000 });

async function lock(page: Page) {
  const button = page.getByRole("button", { name: "Lock the screen" });
  await expect(async () => {
    if ((await button.count()) === 0) await tapPicture(page);
    await button.tap({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expect(
    page.getByRole("button", { name: "Unlock the screen" }),
  ).toBeVisible();
}

test("a learner locks a lesson held sideways, nothing touches it, and unlocks it", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("screen_lock");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await watchSideways(page);
  const address = page.url();
  await lock(page);
  const before = await video(page);

  // Taps, a double tap on a side, every swipe, keys, and Back.
  await page.touchscreen.tap(422, 195);
  await page.touchscreen.tap(780, 195);
  await page.touchscreen.tap(780, 195);
  await swipe(page, { x: 800, y: 120 }, { x: 800, y: 330 });
  await swipe(page, { x: 422, y: 120 }, { x: 422, y: 330 });
  await page.keyboard.press("Space");
  await page.keyboard.press("k");
  await page.keyboard.press("ArrowRight");
  await page.evaluate(() => window.history.back());
  await expect(
    page.getByRole("button", { name: "Unlock the screen" }),
  ).toBeVisible();

  expect(page.url()).toBe(address);
  expect(await isFullscreen(page)).toBe(true);
  const after = await video(page);
  expect(after.playing).toBe(true);
  expect(after.volume).toBe(before.volume);
  // It played on by itself: no jump of ten seconds.
  expect(after.seconds).toBeGreaterThan(before.seconds);
  expect(after.seconds - before.seconds).toBeLessThan(9);
  await expect(
    page.getByRole("button", { name: "Settings", exact: true }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Unlock the screen" }).tap();
  await expect(
    page.getByRole("button", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Lock the screen" }),
  ).toBeVisible();
});

test("a phone that leaves full screen by itself is not left locked", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("screen_lock_left");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await watchSideways(page);
  await lock(page);

  await page.evaluate(() => document.exitFullscreen());
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("button", { name: "Unlock the screen" }),
  ).toHaveCount(0);

  // The lesson answers again: a tap brings its buttons, and Pause pauses.
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  await expect(async () => {
    if ((await pause.count()) === 0) await tapPicture(page);
    await pause.tap({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expect.poll(async () => (await video(page)).playing).toBe(false);
});

test("a locked lesson runs into the next one and stays locked", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("screen_lock_end");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await watchSideways(page);
  await lock(page);

  // The lesson's end screen comes, but only "Unlock" answers over it.
  const cancel = page.getByRole("button", { name: /Cancel/u });
  await expect(cancel).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  const place = (await cancel.boundingBox())!;
  await page.touchscreen.tap(
    place.x + place.width / 2,
    place.y + place.height / 2,
  );
  const unlock = page.getByRole("button", { name: "Unlock the screen" });
  await expect(unlock).toBeVisible();
  await expect(cancel).toBeVisible();

  await expect(page).toHaveURL(/lecture-2$/u);
  await expect.poll(async () => (await video(page)).playing).toBe(true);
  // The keyboard unlocks too, and that key does nothing else: the first
  // press brings the button, the second presses it.
  await page.waitForTimeout(3_200);
  await page.keyboard.press("Space");
  await expect(unlock).toBeFocused();
  await page.keyboard.press("Space");
  await expect(
    page.getByRole("button", { name: "Lock the screen" }),
  ).toBeVisible();
  expect((await video(page)).playing).toBe(true);
});

test("with the lessons open beside the video, Settings and the lock both answer", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("screen_lock_lessons");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await watchSideways(page);

  // Paused, the buttons stay on screen.
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  await expect(async () => {
    if ((await pause.count()) === 0) await tapPicture(page);
    await pause.tap({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  // Offered once the player knows the phone is sideways: before that, the
  // lessons open as a sheet and not beside the video.
  await expect(
    page.getByRole("button", { name: "Lock the screen" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Open lessons", exact: true })
    .tap({ timeout: 5_000 });
  await expect(
    page.getByRole("button", { name: "Close lessons", exact: true }).first(),
  ).toBeVisible();

  // A tap on the middle of Settings, as a finger does it.
  await page
    .getByRole("button", { name: "Settings", exact: true })
    .tap({ timeout: 5_000 });
  await expect(page.getByText("Playback speed").first()).toBeVisible();
  await page.keyboard.press("Escape");

  await page
    .getByRole("button", { name: "Lock the screen" })
    .tap({ timeout: 5_000 });
  await expect(
    page.getByRole("button", { name: "Unlock the screen" }),
  ).toBeVisible();
});
