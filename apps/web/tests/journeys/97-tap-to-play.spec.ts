/**
 * A browser may refuse to start a video by itself: on a phone, or when the
 * lesson took so long to open that the press which opened it no longer
 * counts. The learner used to get a still picture at 0:00 with no word.
 * The player now says "Tap to play", and that press plays with sound.
 *
 * Every look into the page by the test (`expect`, `evaluate`) counts as a
 * press for Chrome, which would then let the video start. So the first test
 * keeps its hands off the page until the video has been refused.
 */
import type { Page } from "@playwright/test";

import { PORTS } from "./support/ports";
import {
  expect,
  expectVideoToPlay,
  lessonInList,
  openLesson,
  pauseVideo,
  test,
} from "./support/test";

// Chrome's strictest rule, as on a phone: each video needs its own press.
test.use({
  launchOptions: { args: ["--autoplay-policy=user-gesture-required"] },
});

/** How long Chrome counts a press for a video that starts later: 5 s. */
const PRESS_FORGOTTEN_MS = 6_000;

const tapToPlay = (page: Page) =>
  page.getByRole("button", { name: "Tap to play", exact: true });

/**
 * The video on screen. The player keeps a second one, unseen, for the
 * lesson before or after, and the two trade places from lesson to lesson.
 */
const shownVideo = (page: Page) =>
  page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>(
      "video:not([data-player-standby])",
    );
    return video ? { muted: video.muted, paused: video.paused } : null;
  });

/** The press started the video on screen, with sound, and it moves on. */
async function expectPlayingWithSound(page: Page) {
  await expect
    .poll(() => shownVideo(page))
    .toEqual({ muted: false, paused: false });
  const seconds = () =>
    page.evaluate(
      () =>
        document.querySelector<HTMLVideoElement>(
          "video:not([data-player-standby])",
        )?.currentTime ?? 0,
    );
  const from = await seconds();
  await expect.poll(seconds).toBeGreaterThan(from + 1);
}

test("a lesson that opens too slowly to start by itself asks for a tap, and the tap plays it with sound", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse({
    // The first has no video, so no press has been given to one yet.
    lessons: [{ video: "none" }, {}],
  });
  await academy.giveCourse(await academy.signedInLearner("tapper"), course);

  let connectionReturns = () => {};
  const held = new Promise<void>((resolve) => (connectionReturns = resolve));
  await context.route(
    (url) => url.pathname.endsWith("/lessons/2/playback-bootstrap"),
    async (route) => {
      await held;
      await route.continue();
    },
  );
  await openLesson(page, course, 1);
  // Pressed again if the page was not listening yet.
  await expect(async () => {
    await lessonInList(page, 2).click();
    await expect(page).toHaveURL(/\/lecture-2$/u, { timeout: 2_000 });
  }).toPass();
  await page.waitForTimeout(PRESS_FORGOTTEN_MS);
  const firstPart = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.port === String(PORTS.cdn) && url.pathname.endsWith(".m4s");
  });
  connectionReturns();
  await firstPart;
  // The video is in, and has been asked to play.
  await page.waitForTimeout(4_000);

  await expect(tapToPlay(page)).toBeVisible();
  expect(await shownVideo(page)).toEqual({ muted: false, paused: true });

  await tapToPlay(page).click();
  await expect(tapToPlay(page)).toBeHidden();
  await expectPlayingWithSound(page);

  // Paused by the learner: the player's own buttons, not the prompt.
  await pauseVideo(page);
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(tapToPlay(page)).toBeHidden();
});

test("the next lesson, refused when it follows by itself, asks for a tap and answers the keyboard", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("follower"), course);
  // An iPhone that lets nothing start more than 5 s after a press. The
  // page plays the browser here: whether Chrome itself refuses depends on
  // which of the player's two videos the next lesson was prepared in.
  await page.addInitScript(() => {
    let pressedAt = -Infinity;
    for (const type of ["pointerup", "keydown"]) {
      window.addEventListener(
        type,
        (event) => {
          if (event.isTrusted) pressedAt = performance.now();
        },
        true,
      );
    }
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      return performance.now() - pressedAt < 5_000
        ? play.call(this)
        : Promise.reject(new DOMException("No press", "NotAllowedError"));
    };
  });

  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  // Watched to its end; the next lesson follows after the countdown.
  await expect(page).toHaveURL(
    new RegExp(`/learn/${course.slug}/lecture-2$`, "u"),
    { timeout: 40_000 },
  );
  await expect(tapToPlay(page)).toBeVisible();

  await tapToPlay(page).press("Enter");
  await expect(tapToPlay(page)).toBeHidden();
  await expectPlayingWithSound(page);
});
