/**
 * A deploy removes the files an open tab has not loaded yet. A recording is
 * not a lesson video, so a missing file reloaded the page under it: the
 * recording closed and the place in it was lost. Pressing "Watch the
 * recording" after a release reloaded the page and never opened it.
 *
 * The class is not held for real: the page's real answers are rewritten to
 * say it is over and recorded, and the test CDN's video is the recording.
 */
import type { Page } from "@playwright/test";

import { PORTS, WEB_URL } from "./support/ports";
import { expect, test, type Academy } from "./support/test";

type Marked = Window & { sameDocument?: boolean };

const API_URL = `http://127.0.0.1:${PORTS.api}`;
const RECORDING_PATH = "/videos/class-recording/master.m3u8";

/** Good for an hour, so the player asks for no other token. */
const anHourFromNow = () => Date.now() + 3_600_000;

const markDocument = (page: Page) =>
  page.evaluate(() => {
    (window as Marked).sameDocument = true;
  });

const isSameDocument = (page: Page) =>
  page.evaluate(() => (window as Marked).sameDocument === true);

/** Where the playing video is, or -1 when none is playing. */
const playingAt = (page: Page) =>
  page.evaluate(() => {
    const video = [...document.querySelectorAll("video")].find(
      (element) => element.currentSrc !== "",
    );
    return video && !video.paused ? video.currentTime : -1;
  });

/** Changes what the real API answered. */
async function rewrite(
  page: Page,
  path: RegExp,
  change: (data: any) => object,
) {
  await page.route(
    (url) => url.origin === API_URL && path.test(url.pathname),
    async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: { ...body, data: { ...body.data, ...change(body.data) } },
      });
    },
  );
}

/** A release while a video plays: the page stays and the video goes on. */
async function releaseLeavesItPlaying(page: Page) {
  await expect.poll(() => playingAt(page)).toBeGreaterThan(0);
  const before = await playingAt(page);
  await markDocument(page);
  // A reload starts at once; none may come.
  const reloaded = page.waitForEvent("load", { timeout: 2_000 }).then(
    () => true,
    () => false,
  );
  await page.evaluate(() => {
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  });

  expect(await reloaded).toBe(false);
  expect(await isSameDocument(page)).toBe(true);
  await expect.poll(() => playingAt(page)).toBeGreaterThan(before + 2);
}

/** A learner's workshop whose class is over and recorded. */
async function recordedWorkshop(page: Page, academy: Academy) {
  const live = await academy.createLiveClass("releaserecording");
  await academy.signInAs(live.learner);
  await rewrite(page, /\/workshops\/[^/]+$/u, (workshop) => ({
    sessions: workshop.sessions.map((session: object) => ({
      ...session,
      startsAt: new Date(Date.now() - 7_200_000).toISOString(),
      endsAt: new Date(Date.now() - 3_600_000).toISOString(),
      liveState: "ended",
      hasRecording: true,
      recordingLessonPath: null,
    })),
  }));
  await rewrite(page, /\/workshops\/[^/]+\/me$/u, () => ({
    canWatchRecordings: true,
  }));
  await page.route(/\/recording\/playback$/u, (route) =>
    route.fulfill({
      headers: {
        "Access-Control-Allow-Origin": WEB_URL,
        "Access-Control-Allow-Credentials": "true",
      },
      json: {
        success: true,
        data: {
          manifestUrl: RECORDING_PATH,
          mediaKey: "class-recording",
          segmentToken: "token",
          segmentTokenExpiresAt: Math.floor(anHourFromNow() / 1_000),
          title: "Class recording",
          duration: 12,
        },
      },
    }),
  );
  return live;
}

test("a release does not close a recording that is playing", async ({
  page,
  academy,
}) => {
  const live = await recordedWorkshop(page, academy);
  await page.goto(`/workshops/${live.workshopSlug}`);
  await page.getByRole("button", { name: "Watch the recording" }).click();

  await releaseLeavesItPlaying(page);
});

test("a release does not reload the page under a class replay", async ({
  page,
  academy,
}) => {
  const live = await academy.createLiveClass("releasereplay");
  await academy.signInAs(live.learner);
  await rewrite(page, /\/live$/u, () => ({
    state: "ended",
    stream: {
      playlistUrl: `http://127.0.0.1:${PORTS.cdn}${RECORDING_PATH}`,
      token: "token",
      expiresAt: new Date(anHourFromNow()).toISOString(),
    },
  }));
  await page.goto(`/workshops/${live.workshopSlug}/live/${live.sessionId}`);

  await releaseLeavesItPlaying(page);
});

test("a recording still opens after a release", async ({ page, academy }) => {
  const live = await recordedWorkshop(page, academy);
  // The workshop page gets the player ready.
  const playerLoaded = Promise.all(
    [/shaka-player/u, /lessonVideoSource/u, /workshopRecordingEngine/u].map(
      (file) =>
        page.waitForEvent("requestfinished", {
          predicate: (request) => file.test(request.url()),
          timeout: 30_000,
        }),
    ),
  );
  // Kept quiet if something before it fails.
  playerLoaded.catch(() => undefined);

  await page.goto(`/workshops/${live.workshopSlug}`);
  const watch = page.getByRole("button", { name: "Watch the recording" });
  await expect(watch).toBeEnabled();
  await playerLoaded;

  // The release: the player's files are gone.
  await page.route(
    (url) =>
      url.origin === WEB_URL &&
      /shaka|lessonVideoSource|workshopRecordingEngine/u.test(url.pathname),
    (route) => route.fulfill({ status: 404 }),
  );
  await markDocument(page);
  await watch.click();

  await expect.poll(() => playingAt(page)).toBeGreaterThan(1);
  expect(await isSameDocument(page)).toBe(true);
});

/**
 * Holds back one of the app's own files, to be lost when the test says: the
 * release then comes while the recording plays, whenever the file was asked
 * for.
 */
async function holdFile(page: Page, file: RegExp) {
  let lose = () => {};
  const lost = new Promise<void>((resolve) => {
    lose = resolve;
  });
  let asked = 0;
  await page.route(
    (url) => url.origin === WEB_URL && file.test(url.pathname),
    async (route) => {
      asked += 1;
      await lost;
      await route.fulfill({ status: 404 });
    },
  );
  return { asked: () => asked, lose: () => lose() };
}

/**
 * The shell gets its closed menus ready once the page has settled. A file
 * one of them needs is gone: the recording plays on in the same page.
 */
async function lostMenuFileLeavesItPlaying(
  page: Page,
  academy: Academy,
  file: RegExp,
) {
  const held = await holdFile(page, file);
  const live = await recordedWorkshop(page, academy);
  await page.goto(`/workshops/${live.workshopSlug}`);
  await page.getByRole("button", { name: "Watch the recording" }).click();
  await expect.poll(() => playingAt(page)).toBeGreaterThan(0);
  // The test video is short: keep it going while the page settles.
  await page.evaluate(() => {
    for (const video of document.querySelectorAll("video")) video.loop = true;
  });
  await expect.poll(held.asked).toBeGreaterThan(0);

  await markDocument(page);
  // Past every warm-up, the latest of which comes a few seconds after load.
  const reloaded = page.waitForEvent("load", { timeout: 8_000 }).then(
    () => true,
    () => false,
  );
  held.lose();

  expect(await reloaded).toBe(false);
  expect(await isSameDocument(page)).toBe(true);
  const before = await playingAt(page);
  expect(before).toBeGreaterThanOrEqual(0);
  // Still going, and not merely stopped (-1): the time moves, or wraps around.
  await expect
    .poll(async () => {
      const at = await playingAt(page);
      return at >= 0 && at !== before;
    })
    .toBe(true);
}

test("a release that takes the profile menu does not close a recording", async ({
  page,
  academy,
}) => {
  await lostMenuFileLeavesItPlaying(page, academy, /\/shell\/ProfileMenu\./u);
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('a release that takes the "You" sheet does not close a recording', async ({
    page,
    academy,
  }) => {
    await lostMenuFileLeavesItPlaying(
      page,
      academy,
      /\/components\/ui\/drawer\./u,
    );
  });
});
