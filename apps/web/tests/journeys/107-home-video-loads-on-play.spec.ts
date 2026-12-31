/**
 * Most visitors of the home page never play its welcome video. Its first 18
 * seconds used to be downloaded for each of them once the page was idle; now
 * none of it is before Play is pressed, and that one press plays it. What the
 * idle page readies instead is the start of the first free lesson on screen.
 */
import type { HomePageSettings } from "@veolms/contracts";
import type { APIRequestContext, Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { PORTS, WEB_URL } from "./support/ports";
import { expect, test, type Academy } from "./support/test";

/**
 * The page used to wait at most 4 s for a quiet moment, then fetched the
 * player and the video. This leaves it as long again, and more.
 */
const QUIET_MS = 10_000;
/** The most that is readied of a free lesson. */
const MOST_READIED_BYTES = 1_500_000;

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

/** The size of each file this page got from the CDN, by video. */
function filesReceived(page: Page) {
  const received: { mediaId: string; bytes: number }[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    const mediaId = /^\/videos\/([^/]+)\//u.exec(url.pathname)?.[1];
    if (url.port !== String(PORTS.cdn) || !mediaId) return;
    const bytes = Number(response.headers()["content-length"]);
    received.push({ mediaId, bytes });
  });
  return (mediaId: string | null) =>
    received
      .filter((file) => file.mediaId === mediaId)
      .reduce((total, { bytes }) => total + bytes, 0);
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

  const received = filesReceived(page);
  await page.goto("/");
  const play = page.getByRole("button", { name: "Play video" });
  await expect(play).toBeVisible();
  await page.waitForTimeout(QUIET_MS);
  expect(
    await academy.videoFilesRequested(welcome, 1),
    "files of the welcome video asked for before Play",
  ).toEqual([]);

  // The free course on screen: the start of its first lesson is readied.
  await page
    .getByRole("heading", { name: free.title })
    .first()
    .scrollIntoViewIfNeeded();
  const readied = async () =>
    (await academy.videoFilesRequested(free, 1)).map(({ file }) => file);
  await expect
    .poll(readied, { timeout: 30_000 })
    .toContainEqual(expect.stringMatching(/\.m4s$/u));
  await page.waitForTimeout(1_000);
  const readiedBeforePlay = await readied();
  const freeLesson = free.lessons[0]!.mediaId;
  expect(received(freeLesson)).toBeGreaterThan(0);
  expect(received(freeLesson)).toBeLessThanOrEqual(MOST_READIED_BYTES);
  expect(await academy.videoFilesRequested(welcome, 1)).toEqual([]);

  // One press, and the welcome video plays.
  await play.click();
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
  expect(
    (await academy.videoFilesRequested(welcome, 1)).map(({ file }) => file),
  ).toContainEqual(expect.stringMatching(/\.m4s$/u));
  expect(await readied()).toEqual(readiedBeforePlay);
});
