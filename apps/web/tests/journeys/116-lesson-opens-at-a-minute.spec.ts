/**
 * A link that names a second of a lesson's video (`?t=8`) opens the video
 * there, once; without one a lesson starts as it always did. The test video
 * is 12 seconds long.
 */
import {
  expect,
  expectNoVideo,
  expectVideoToPlay,
  openLesson,
  pauseVideo,
  test,
  videoPosition,
} from "./support/test";
import type { Page } from "@playwright/test";
import type { TestCourse } from "./support/test";

const openAt = (page: Page, course: TestCourse, lesson: number, t: number) =>
  page.goto(`/learn/${course.slug}/lecture-${lesson}?t=${t}`);

/** Where the video stood each time it began to play on this page. */
async function noteStarts(page: Page) {
  await page.addInitScript(() => {
    const starts: number[] = [];
    Object.assign(window, { videoStarts: starts });
    document.addEventListener(
      "playing",
      (event) => starts.push((event.target as HTMLVideoElement).currentTime),
      { capture: true },
    );
  });
  // Pressed Play is not yet playing: the first start is waited for.
  return async () => {
    const start = await page.waitForFunction(() => {
      const [first] = (window as unknown as { videoStarts: number[] })
        .videoStarts;
      return first === undefined ? null : { first };
    });
    return (await start.jsonValue())!.first;
  };
}

test("a link with a second opens the video there, over the place left before, and only once", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({});
  await academy.giveCourse(await academy.signedInLearner("at_minute"), course);
  const firstStart = await noteStarts(page);

  // Without a second: from the beginning.
  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 6);
  expect(await firstStart()).toBeLessThan(1);
  await pauseVideo(page);

  // The link wins over the place just left, and leaves the address.
  await openAt(page, course, 1, 3);
  await expectVideoToPlay(page, 6);
  const start = await firstStart();
  expect(start).toBeGreaterThanOrEqual(2.5);
  expect(start).toBeLessThan(4);
  await expect(page).toHaveURL(/\/lecture-1$/u);
  await pauseVideo(page);

  // After a reload, the place they came to, not the link's.
  const left = await videoPosition(page);
  await page.reload();
  await expectVideoToPlay(page, left);
  expect(await firstStart()).toBeGreaterThan(left - 1);
});

test("a link to a second near the end opens there, and one past the end is as no second", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({});
  await academy.giveCourse(await academy.signedInLearner("at_the_end"), course);
  const firstStart = await noteStarts(page);

  await openAt(page, course, 1, 999);
  await expectVideoToPlay(page, 4);
  expect(await firstStart()).toBeLessThan(1);
  await pauseVideo(page);
  const left = await videoPosition(page);

  // With a place left before, that place.
  await openAt(page, course, 1, 999);
  await expectVideoToPlay(page, left);
  const start = await firstStart();
  expect(start).toBeGreaterThan(left - 1);
  expect(start).toBeLessThan(left + 1);

  // In the last seconds: there, not from the beginning.
  await openAt(page, course, 1, 10);
  await expectVideoToPlay(page, 10);
  expect(await firstStart()).toBeGreaterThanOrEqual(9.5);
});

test("a link to a second of a locked lesson opens the lock, and no video", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({});
  await academy.signedInLearner("at_a_lock");
  await openAt(page, course, 2, 8);
  await expect(
    page.getByRole("alert").getByRole("heading", { name: "Ready to dive in?" }),
  ).toBeVisible();
  await expectNoVideo(page);

  // The free lesson opened after it starts as always.
  const firstStart = await noteStarts(page);
  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 2);
  expect(await firstStart()).toBeLessThan(1);
});
