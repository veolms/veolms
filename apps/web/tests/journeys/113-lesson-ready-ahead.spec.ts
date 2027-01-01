/**
 * A lesson is got ready before it is opened: a mouse press on it already
 * fetches its first pieces, and in a lesson's last minute the next one is
 * prepared, which a pointer resting on another lesson does not undo.
 *
 * Not seen here: that a press asks for no key. No lesson of the test academy
 * is protected.
 */
import type { Page } from "@playwright/test";

import {
  type Academy,
  expect,
  expectVideoToPlay,
  lessonInList,
  openLesson,
  pauseVideo,
  test,
  type TestCourse,
} from "./support/test";

/** A computer with room for a second, hidden player, whatever runs the test. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 });
    Object.defineProperty(navigator, "deviceMemory", { value: 8 });
  });
});

/** Lesson 1 has no video, so what is fetched is for a lesson not opened yet. */
const readingFirst = {
  lessons: [
    { preview: true, video: "none" as const },
    { preview: true },
    { preview: true },
  ],
};

/** The files of lesson N's video that were sent, in order. */
async function filesSent(
  academy: Academy,
  course: TestCourse,
  lessonNumber: number,
) {
  const requests = await academy.videoFilesRequested(course, lessonNumber);
  return requests
    .filter(({ file, status }) => status === 200 && /\.m(?:4s|p4)$/u.test(file))
    .map(({ file }) => file);
}

/** Waits for lesson N's first piece; returns all that was sent by then. */
async function firstPiecesSent(
  academy: Academy,
  course: TestCourse,
  lessonNumber: number,
) {
  await expect
    .poll(() => filesSent(academy, course, lessonNumber), { timeout: 30_000 })
    .toContainEqual(expect.stringContaining("segment_000.m4s"));
  return filesSent(academy, course, lessonNumber);
}

async function expectNoneSentTwice(
  academy: Academy,
  course: TestCourse,
  lessonNumber: number,
  ready: string[],
) {
  const sent = await filesSent(academy, course, lessonNumber);
  expect(
    sent.filter((file) => ready.includes(file)).sort(),
    "each piece got ready was fetched once",
  ).toEqual([...ready].sort());
}

/**
 * Only a video in the folder a real lesson has is got ready by a press, and
 * the test CDN keeps its videos in another, so the address is changed here.
 * `switchesOff`: player changes the API says are turned off.
 */
async function likeRealLessons(page: Page, switchesOff: string[] = []) {
  await page.route(/\/playback-bootstrap(?:\?|$)/u, async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const body = JSON.parse(
      (await response.text()).replaceAll("/videos/", "/protected/transcoded/"),
    );
    if (switchesOff.length > 0) body.data.playerSwitchesOff = switchesOff;
    await route.fulfill({ response, json: body });
  });
  await page.route(/\/protected\/transcoded\//u, (route) =>
    route.continue({
      url: route.request().url().replace("/protected/transcoded/", "/videos/"),
    }),
  );
}

/**
 * A pointer that rests on a lesson for 0.12 s gets it ready too. That wait is
 * made endless here: what is fetched is then the press's doing.
 */
async function withoutHover(page: Page) {
  await page.route(/\/earlyHlsPreload\.ts/u, async (route) => {
    const response = await route.fetch();
    const code = await response.text();
    const body = code.replace(
      /(?<=LESSON_HOVER_PRELOAD_DELAY_MS = )\d+/u,
      "600000",
    );
    expect(body, "the hover's wait is found").not.toBe(code);
    await route.fulfill({ response, body });
  });
}

/** The start answer of lesson N reaches the page. */
const startAnswer = (page: Page, lessonNumber: number) =>
  page.waitForResponse(
    (response) =>
      response.ok() &&
      new URL(response.url()).pathname.endsWith(
        `/lessons/${lessonNumber}/playback-bootstrap`,
      ),
    { timeout: 30_000 },
  );

test("pressing the mouse on a lesson fetches its first pieces, and letting go plays it without fetching them again", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse(readingFirst);
  await likeRealLessons(page);
  await withoutHover(page);
  // The neighbour's answer is asked for once the page has settled.
  const settled = startAnswer(page, 2);
  await openLesson(page, course, 1);
  await settled;

  await lessonInList(page, 3).hover();
  expect(await filesSent(academy, course, 3)).toEqual([]);
  await page.mouse.down();
  const ready = await firstPiecesSent(academy, course, 3);
  await expect(page, "it is not opened yet").toHaveURL(/\/lecture-1$/u);

  await page.mouse.up();
  await expect(page).toHaveURL(/\/lecture-3$/u);
  await expectVideoToPlay(page);
  await expectNoneSentTwice(academy, course, 3, ready);
});

test("the next lesson, got ready near the end of this one, stays ready while the pointer rests on another lesson", async ({
  page,
  academy,
}) => {
  test.slow();
  // In the test CDN's own folder no piece is kept on the device: one got
  // ready is fetched again when its preparation was thrown away.
  // Lesson 3 has no video: lesson 2 is so short that the one after it is got
  // ready as it opens, and the page may then fetch lesson 2's start again.
  const course = await academy.createCourse({
    lessons: [
      { preview: true },
      { preview: true },
      { preview: true, video: "none" },
      { preview: true },
    ],
  });
  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 1);
  // The slowest speed: the short test video is not to end meanwhile.
  for (let step = 0; step < 3; step += 1) {
    await page.keyboard.press("Shift+Comma");
  }
  await firstPiecesSent(academy, course, 2);
  await pauseVideo(page);

  const heard = startAnswer(page, 4);
  await lessonInList(page, 4).hover();
  await heard;
  // Nothing to wait for: in this time it must not take the next one's place.
  await page.waitForTimeout(3_000);
  const ready = await filesSent(academy, course, 2);

  await lessonInList(page, 2).click();
  await expect(
    page.getByRole("region", { name: "Lesson video player for Lesson 2" }),
  ).toBeVisible();
  // Not expectVideoToPlay: it may look at the hidden one of the two videos,
  // which does not count.
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          [
            ...document.querySelectorAll<HTMLVideoElement>(
              "video:not([data-player-standby])",
            ),
          ].some(
            (video) => !video.paused && !video.error && video.currentTime > 2,
          ),
        ),
      { message: "lesson 2 plays past 2 seconds", timeout: 25_000 },
    )
    .toBe(true);
  await expectNoneSentTwice(academy, course, 2, ready);
});

test("with getting ready turned off by the API a press fetches nothing ahead, and the lesson still plays", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse(readingFirst);
  await likeRealLessons(page, ["preparedLessonKept"]);
  await withoutHover(page);
  // The page hears of the switch with its first start answer.
  const settled = startAnswer(page, 2);
  await openLesson(page, course, 1);
  await settled;

  const heard = startAnswer(page, 3);
  await lessonInList(page, 3).hover();
  await page.mouse.down();
  await heard;
  // Nothing to wait for: no piece may come in this time.
  await page.waitForTimeout(3_000);
  expect(await filesSent(academy, course, 3)).toEqual([]);

  await page.mouse.up();
  await expect(page).toHaveURL(/\/lecture-3$/u);
  await expectVideoToPlay(page);
});
