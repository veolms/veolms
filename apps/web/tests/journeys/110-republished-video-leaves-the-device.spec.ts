/**
 * A lesson's video is kept on the device while it is watched. Once the lesson
 * is published again with a new video, the old one is of no use: it leaves
 * the device soon after the lesson is opened, unless it is open in a tab.
 */
import type { BrowserContext, Page } from "@playwright/test";

import {
  type Academy,
  expect,
  expectVideoToPlay,
  openLesson,
  pauseVideo,
  test,
  type TestCourse,
} from "./support/test";

/** The page waits 10 s, then for a quiet moment, before it tidies up. */
const TIDIED_UP_MS = 45_000;

/**
 * The test CDN keeps a video at `/videos/<media>/`, which no page keeps on
 * the device. Here it comes from `/videos/transcoded/<media>-v<n>/`, as the
 * real one's; `publishAgain` moves lesson N to its next folder.
 */
async function publishedFolders(context: BrowserContext) {
  const versions = new Map<string, number>();
  const folderOf = (media: string) => `${media}-v${versions.get(media) ?? 1}`;
  await context.route(/\/playback-bootstrap(?:\?|$)/u, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /\/videos\/([\w-]+)\//gu,
      (_, media: string) => `/videos/transcoded/${folderOf(media)}/`,
    );
    await route.fulfill({ response, body });
  });
  await context.route(/\/videos\/transcoded\//u, (route) =>
    route.continue({
      url: route
        .request()
        .url()
        .replace(/\/transcoded\/([\w-]+)-v\d+\//u, "/$1/"),
    }),
  );
  const mediaOf = (course: TestCourse, lesson: number) =>
    course.lessons[lesson - 1]!.mediaId!;
  return {
    folder: (course: TestCourse, lesson: number) =>
      folderOf(mediaOf(course, lesson)),
    publishAgain(course: TestCourse, lesson: number) {
      const media = mediaOf(course, lesson);
      versions.set(media, (versions.get(media) ?? 1) + 1);
    },
  };
}

/** How many pieces of a folder the device lists, and how many it holds. */
function keptOf(page: Page, folder: string) {
  return page.evaluate(async (name) => {
    const inFolder = (url: string) => url.includes(`/transcoded/${name}/`);
    const cache = await caches.open("veolms-video-segments-v1");
    const held = (await cache.keys()).filter(({ url }) => inFolder(url));
    const listed = await new Promise<string[]>((resolve, reject) => {
      const opening = indexedDB.open("veolms-video-segments");
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const all = opening.result
          .transaction("segments")
          .objectStore("segments")
          .getAllKeys();
        all.onerror = () => reject(all.error);
        all.onsuccess = () => {
          opening.result.close();
          resolve(all.result as string[]);
        };
      };
    });
    return { listed: listed.filter(inFolder).length, held: held.length };
  }, folder);
}

const NOTHING = { listed: 0, held: 0 };

/** Lesson N watched in a tab of its own until pieces of it are kept. */
async function watch(
  context: BrowserContext,
  course: TestCourse,
  lesson: number,
  folder: string,
) {
  const page = await context.newPage();
  await openLesson(page, course, lesson);
  await expectVideoToPlay(page);
  await expect
    .poll(async () => (await keptOf(page, folder)).held, {
      message: "the video is kept on the device",
    })
    .toBeGreaterThan(2);
  return page;
}

const twoOpenLessons = (academy: Academy) =>
  academy.createCourse({ lessons: [{ preview: true }, { preview: true }] });

test("a lesson published again: its old video leaves the device, the new one and other lessons stay", async ({
  context,
  academy,
}) => {
  test.slow();
  const course = await twoOpenLessons(academy);
  const videos = await publishedFolders(context);
  const old = videos.folder(course, 1);
  const other = videos.folder(course, 2);
  await (await watch(context, course, 1, old)).close();
  await (await watch(context, course, 2, other)).close();

  videos.publishAgain(course, 1);
  const page = await watch(context, course, 1, videos.folder(course, 1));

  await expect
    .poll(() => keptOf(page, old), { timeout: TIDIED_UP_MS })
    .toEqual(NOTHING);
  const now = await keptOf(page, videos.folder(course, 1));
  expect(now.held).toBeGreaterThan(2);
  expect((await keptOf(page, other)).held).toBeGreaterThan(2);
});

test("a lesson published again while it is open in another tab: its old video stays until that tab is closed", async ({
  context,
  academy,
}) => {
  test.slow();
  const course = await twoOpenLessons(academy);
  const videos = await publishedFolders(context);
  const old = videos.folder(course, 1);
  const open = await watch(context, course, 1, old);
  await pauseVideo(open);

  videos.publishAgain(course, 1);
  // The second tab asks the others first, and removes what no tab answers for
  // a second later: 5 s after the question the old video would be gone.
  const asked = open.evaluate(
    (name) =>
      new Promise<void>((resolve) => {
        new BroadcastChannel("veolms-video-segments").addEventListener(
          "message",
          ({ data }) => {
            if (data?.inUse?.includes(name)) resolve();
          },
        );
      }),
    old,
  );
  const second = await watch(context, course, 1, videos.folder(course, 1));
  await asked;
  await second.waitForTimeout(5_000);
  expect((await keptOf(second, old)).held).toBeGreaterThan(2);
  await second.close();
  await open.close();

  const third = await watch(context, course, 1, videos.folder(course, 1));
  await expect
    .poll(() => keptOf(third, old), { timeout: TIDIED_UP_MS })
    .toEqual(NOTHING);
});

test("a lesson that takes another one's number leaves that one's video on the device", async ({
  context,
  academy,
}) => {
  test.slow();
  const course = await twoOpenLessons(academy);
  const videos = await publishedFolders(context);
  const first = videos.folder(course, 1);
  const old = videos.folder(course, 2);
  await (await watch(context, course, 1, first)).close();
  await (await watch(context, course, 2, old)).close();

  // The second lesson is number 1 now, and published again as well, which
  // shows when the page has tidied up.
  await academy.unpublishLesson(course, 1);
  videos.publishAgain(course, 2);
  const page = await watch(context, course, 1, videos.folder(course, 2));

  await expect
    .poll(() => keptOf(page, old), { timeout: TIDIED_UP_MS })
    .toEqual(NOTHING);
  expect((await keptOf(page, first)).held).toBeGreaterThan(2);
});

test("a tab closed while it keeps or removes a piece leaves nothing behind after the next opening", async ({
  context,
  academy,
}) => {
  test.slow();
  const course = await twoOpenLessons(academy);
  const videos = await publishedFolders(context);
  const old = videos.folder(course, 1);
  const first = await watch(context, course, 1, old);
  // As a tab leaves it that is closed between keeping a piece and listing it.
  await first.evaluate(async (name) => {
    const cache = await caches.open("veolms-video-segments-v1");
    const kept = (await cache.keys()).find(({ url }) => url.includes(name))!;
    const unlisted = new URL("segment_099.m4s", kept.url);
    await cache.put(unlisted, new Response("a piece"));
  }, old);
  await first.close();

  videos.publishAgain(course, 1);
  // This tab gets no further than one piece.
  const second = await context.newPage();
  await second.addInitScript(() => {
    const remove = Cache.prototype.delete;
    let calls = 0;
    Cache.prototype.delete = function (...args) {
      calls += 1;
      return calls === 1 ? remove.apply(this, args) : new Promise(() => {});
    };
  });
  await openLesson(second, course, 1);
  // Nobody adds to the old folder now, and tidying up is 10 s away.
  const before = (await keptOf(second, old)).held;
  await expectVideoToPlay(second);
  await expect
    .poll(async () => (await keptOf(second, old)).held, {
      timeout: TIDIED_UP_MS,
    })
    .toBe(before - 1);
  await second.close();

  const third = await watch(context, course, 1, videos.folder(course, 1));
  await expect
    .poll(() => keptOf(third, old), { timeout: TIDIED_UP_MS })
    .toEqual(NOTHING);
});
