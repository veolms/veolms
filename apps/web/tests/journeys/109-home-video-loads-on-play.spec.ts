/**
 * Most visitors of the home page never play its welcome video. Its first 18
 * seconds used to be downloaded for each of them once the page was idle; now
 * none of it is before Play is pressed, and that one press plays it. What the
 * idle page readies instead is the start of the first free lesson on screen.
 */
import type { HomePageSettings } from "@veolms/contracts";
import type { APIRequestContext, Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { WEB_URL } from "./support/ports";
import { expect, test, type Academy, type TestCourse } from "./support/test";

/**
 * The page used to wait at most 4 s for a quiet moment, then fetched the
 * player and the video. This leaves it as long again, and more.
 */
const QUIET_MS = 10_000;
/**
 * Readying a lesson gives a piece up by itself after 10 s, so one given up
 * this soon after the press was given up for it.
 */
const GIVEN_UP_MS = 4_000;

/** The home page's settings as the administrator; the browser stays signed out. */
async function homePageSettings(
  request: APIRequestContext,
  academy: Academy,
  change?: HomePageSettings,
): Promise<HomePageSettings> {
  const { session } = await academy.adminSession();
  const response = await request.fetch(`${API}/home/page-settings`, {
    method: change ? "PUT" : "GET",
    headers: { cookie: `${session.name}=${session.value}`, origin: WEB_URL },
    data: change,
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data.settings;
}

/**
 * The pieces of a lesson's video this page asks for, and those it gave up.
 * They are never answered: the lesson stays on its way until it is given up.
 *
 * Only a video in the folder a real lesson has is readied, and the test CDN
 * keeps its videos in another, so the lesson's address is changed here.
 */
async function holdLessonVideo(page: Page, course: TestCourse) {
  const { mediaId } = course.lessons[0]!;
  const cdnFolder = `/videos/${mediaId}/`;
  const lessonFolder = `/protected/transcoded/${mediaId}/`;
  await page.route(
    (url) =>
      url.pathname.endsWith(
        `/courses/${course.slug}/lessons/1/playback-bootstrap`,
      ),
    async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      await route.fulfill({
        response,
        body: body.replaceAll(cdnFolder, lessonFolder),
      });
    },
  );
  const piece = (address: string) => {
    const { pathname } = new URL(address);
    return pathname.includes(lessonFolder) && pathname.endsWith(".m4s")
      ? pathname.split("/").at(-1)!
      : null;
  };
  const asked: string[] = [];
  const givenUp: string[] = [];
  page.on("requestfailed", (failed) => {
    const name = piece(failed.url());
    if (name) givenUp.push(name);
  });
  await page.route(
    (url) => url.pathname.includes(lessonFolder),
    async (route) => {
      const address = route.request().url();
      const name = piece(address);
      if (name) asked.push(name);
      else
        await route.continue({ url: address.replace(lessonFolder, cdnFolder) });
    },
  );
  return { asked, givenUp };
}

let settingsBefore: HomePageSettings | undefined;

// Every visitor of this academy sees the home page: it is put back.
test.afterEach(async ({ request, academy }) => {
  if (settingsBefore) await homePageSettings(request, academy, settingsBefore);
  settingsBefore = undefined;
});

test("a visitor's home page downloads nothing of the welcome video until Play is pressed, and that press plays it", async ({
  page,
  request,
  academy,
}) => {
  test.setTimeout(240_000);
  const welcome = await academy.createCourse({ title: "Welcome video" });
  const free = await academy.createCourse({
    title: `Free course ${Date.now().toString(36)}`,
    pricing: "free",
  });
  settingsBefore = await homePageSettings(request, academy);
  await homePageSettings(request, academy, {
    ...settingsBefore,
    heroVideo: {
      source: "lesson",
      courseId: welcome.id,
      lessonId: welcome.lessons[0]!.id,
    },
    popularCourses: { ...settingsBefore.popularCourses, visible: false },
    freeCourses: {
      ...settingsBefore.freeCourses,
      visible: true,
      selection: "manual",
      courseIds: [free.id],
    },
  });

  const lesson = await holdLessonVideo(page, free);
  const play = page.getByRole("button", { name: "Play video" });
  const expectNoneOfWelcomeVideo = async () =>
    expect(
      await academy.videoFilesRequested(welcome, 1),
      "files of the welcome video asked for before Play",
    ).toEqual([]);

  await page.goto("/");
  await expect(play).toBeVisible();
  await page.waitForTimeout(QUIET_MS);
  await expectNoneOfWelcomeVideo();

  // The free course on screen: the start of its first lesson is readied, once
  // a visit. On a busy machine that may be given up before it gets that far.
  await expect(async () => {
    await page.goto("/");
    // Leaving the last visit gave up what it was waiting for.
    lesson.asked.length = 0;
    lesson.givenUp.length = 0;
    await page
      .getByRole("heading", { name: free.title })
      .scrollIntoViewIfNeeded({ timeout: 15_000 });
    await expect.poll(() => lesson.asked, { timeout: 20_000 }).not.toEqual([]);
  }).toPass({ timeout: 90_000 });
  expect(lesson.givenUp).toEqual([]);
  await expectNoneOfWelcomeVideo();

  // One press: the free lesson is given up, and the welcome video plays.
  await play.click();
  await expect
    .poll(() => lesson.givenUp, { timeout: GIVEN_UP_MS })
    .toEqual(["segment_000.m4s"]);
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          [...document.querySelectorAll("video")].some(
            (video) => !video.paused && !video.error && video.currentTime > 2,
          ),
        ),
      { message: "the welcome video plays past 2 seconds", timeout: 25_000 },
    )
    .toBe(true);
  // Of the free lesson only its first 2 seconds were ever asked for.
  expect(lesson.asked).toEqual(["segment_000.m4s"]);
});
