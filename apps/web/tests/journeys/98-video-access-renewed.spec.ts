/**
 * A lesson's video is fetched with an access token that lives some minutes.
 * The learner never notices: a new one comes before the old one ends, and
 * also when the CDN refuses the one they have. Nothing else asks for one.
 */
import type { Page, Route } from "@playwright/test";

import {
  type Academy,
  expect,
  expectNoVideo,
  expectVideoToPlay,
  openLesson,
  test,
} from "./support/test";

const tokenOf = (route: Route) =>
  new URL(route.request().url()).searchParams.get("t");

/**
 * Counts the new tokens the page asks for; each takes `delayMs` to come.
 *
 * A token begins with the second it ends in, drawn by lot, so now and then a
 * "new" one is the one the page already has. The player then finds it refused
 * once more, waits about 10 s and asks again: it recovers, but later and with
 * one renewal more than counted on. So such a token is drawn again here.
 */
async function countRenewals(page: Page, delayMs = 0) {
  const renewals = { count: 0 };
  const used = new Set<string | null>();
  page.on("request", (request) => {
    used.add(new URL(request.url()).searchParams.get("t"));
  });
  await page.route(/\/playback-token(?:\?|$)/u, async (route) => {
    renewals.count += 1;
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    try {
      let response;
      let token;
      do {
        response = await route.fetch();
        expect(response.status(), "the API gives a new token").toBe(200);
        const body = await response.json();
        token = (body.data ?? body).token;
        expect(token, "the API gives a new token").toBeTruthy();
      } while (used.has(token));
      await route.fulfill({ response });
    } catch (error) {
      if (!page.isClosed()) throw error;
    }
  });
  return renewals;
}

/**
 * From its fourth part (6 s) on, the CDN refuses the video to the token the
 * lesson was opened with. Returns the parts it refused, in order.
 */
async function refuseFirstTokenMidLesson(page: Page, headers = {}) {
  const refused: string[] = [];
  let first: string | null = null;
  await page.route(/\/segment_00\d\.m4s/u, async (route) => {
    const file = /segment_00(\d)/u.exec(route.request().url())!;
    first ??= tokenOf(route);
    if (Number(file[1]) < 3 || tokenOf(route) !== first) {
      return route.continue();
    }
    refused.push(file[0]);
    await route.fulfill({ status: 403, headers });
  });
  return refused;
}

test("a visitor whose video the CDN refuses mid-lesson gets a new token once, and it plays on", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  // A slow evening: the new token takes longer than the first retry.
  const renewals = await countRenewals(page, 2_500);
  const refused = await refuseFirstTokenMidLesson(page);

  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 9);

  expect(refused, "asked again only with the new token").toEqual([
    "segment_003",
  ]);
  expect(renewals.count).toBe(1);
});

test("a video refused without a reason the browser can read plays on too", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const renewals = await countRenewals(page);
  // Without a CORS header of ours the page sees only "failed", no status.
  const refused = await refuseFirstTokenMidLesson(page, {
    "Access-Control-Allow-Origin": "https://elsewhere.example",
  });

  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 9);

  expect(refused.length).toBeGreaterThan(0);
  expect(renewals.count).toBe(1);
});

test("a visitor whose token ends while the video is held up gets one new token, and nothing is refused", async ({
  page,
  academy,
}) => {
  test.slow();
  const course = await academy.createCourse();
  // The new token takes a moment, so the first parts go out with the old one.
  const renewals = await countRenewals(page, 2_500);

  // The lesson opens with a token that has 75 seconds left (one with under a
  // minute is not used at all: the page asks for the lesson again).
  let ends = 0;
  const ending = new Set<string | null>();
  await page.route(/\/playback-bootstrap(?:\?|$)/u, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    ends ||= Math.floor(Date.now() / 1000) + 75;
    const lesson = body.data ?? body;
    lesson.segmentTokenExpiresAt = ends;
    ending.add(lesson.segmentToken);
    await route.fulfill({ response, json: body });
  });
  // The CDN takes it until then, going by when a request arrives. It holds
  // the fourth part back until that moment.
  const refused: string[] = [];
  let sentWithIt = 0;
  await page.route(/\/segment_00\d\.m4s/u, async (route) => {
    const left = ends * 1000 - Date.now();
    if (ending.has(tokenOf(route)) && left <= 0) {
      refused.push(route.request().url());
      return route.fulfill({ status: 403 });
    }
    if (ending.has(tokenOf(route))) sentWithIt += 1;
    if (route.request().url().includes("segment_003") && left > 0) {
      await new Promise((resolve) => setTimeout(resolve, left));
    }
    // The player may have given that request up and asked again meanwhile.
    await route.continue().catch(() => undefined);
  });

  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  await expect
    .poll(() => Date.now() > ends * 1000, { timeout: 90_000 })
    .toBe(true);
  await expectVideoToPlay(page, 9);

  expect(sentWithIt).toBeGreaterThan(0);
  expect(refused).toEqual([]);
  expect(renewals.count).toBe(1);
});

test("a visitor whose video arrives damaged once sees it recover, without a new token", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const renewals = await countRenewals(page);
  // The third part's picture is overwritten the first time it comes. The
  // player loads the lesson again where it was, and asks again for parts it
  // already had.
  let damaged = 0;
  const asked: string[] = [];
  await page.route(/\/segment_00\d\.m4s/u, async (route) => {
    const file = /segment_00\d/u.exec(route.request().url())![0];
    asked.push(file);
    if (file !== "segment_002" || damaged > 0) return route.continue();
    damaged += 1;
    const response = await route.fetch();
    const body = await response.body();
    body.fill(0x5a, body.indexOf("mdat") + 4);
    await route.fulfill({ response, body });
  });

  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 9);

  expect(damaged).toBe(1);
  expect(
    asked.filter((file) => file === "segment_002").length,
    "the damaged part was asked for again",
  ).toBeGreaterThan(1);
  expect(renewals.count).toBe(0);
});

/**
 * The fourth part on waits for `until`. The CDN then refuses it to every token
 * the video was asked for with before; a new one is the CDN's own to judge.
 */
async function refuseFromFourthPart(page: Page, until: Promise<void>) {
  const old = new Set<string | null>();
  let ended = false;
  void until.then(() => {
    ended = true;
  });
  await page.route(/\/segment_00\d\.m4s/u, async (route) => {
    if (!ended) old.add(tokenOf(route));
    const file = /segment_00(\d)/u.exec(route.request().url())!;
    if (Number(file[1]) < 3) return route.continue();
    await until;
    await (
      old.has(tokenOf(route))
        ? route.fulfill({ status: 403 })
        : route.continue()
    ).catch(() => undefined);
  });
}

/** A learner watching lesson 2, whose access ends when `end` is called. */
async function watchUntilAccessEnds(
  page: Page,
  academy: Academy,
  label: string,
) {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner(label);
  await academy.giveCourse(learner, course);
  let accessEnded = () => {};
  await refuseFromFourthPart(
    page,
    new Promise((resolve) => {
      accessEnded = resolve;
    }),
  );
  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  return {
    // From here on the CDN refuses the video, and the API a new token.
    end: async () => {
      await academy.takeCourseAway(learner, course);
      accessEnded();
    },
  };
}

/** Minimizes the playing lesson; returns the small player. */
async function minimize(page: Page) {
  await page.getByRole("region", { name: /^Lesson video player/u }).hover();
  await page.getByRole("button", { name: "Minimize" }).click();
  const small = page.getByLabel(/^Mini player for/u);
  await expect(small).toBeVisible();
  // The lesson's page makes room for the one it was opened from.
  await expect(
    page.getByRole("region", { name: "Lesson discussion" }),
  ).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/learn\//u);
  return small;
}

test("a learner whose access ends mid-lesson is told so, instead of a loader without end", async ({
  page,
  academy,
}) => {
  const access = await watchUntilAccessEnds(page, academy, "access_ends");
  await access.end();

  const lock = page.getByRole("alert");
  await expect(
    lock.getByRole("heading", { name: "Ready to dive in?" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    lock.getByRole("button", { name: "Unlock the course" }),
  ).toBeVisible();
  await expectNoVideo(page);
});

test("a learner whose access ends while the lesson plays in the small player is told so there", async ({
  page,
  academy,
}) => {
  const access = await watchUntilAccessEnds(page, academy, "small_player");
  const small = await minimize(page);
  await access.end();

  await expect(
    small.getByRole("heading", { name: "Ready to dive in?" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    small.getByRole("button", { name: "Unlock the course" }),
  ).toBeVisible();
});

test("a learner whose access ends in a small player brought back by a reload is told so, and finds the lock behind it", async ({
  page,
  academy,
}) => {
  const access = await watchUntilAccessEnds(page, academy, "after_reload");
  const small = await minimize(page);
  // Back and loading its video: it asks for the fourth part again.
  await page.reload({ waitUntil: "commit" });
  await page.waitForRequest(/\/segment_003\.m4s/u);
  await expect(small).toBeVisible();
  await access.end();

  await expect(
    small.getByRole("heading", {
      name: "You can't watch this lesson right now",
    }),
  ).toBeVisible({ timeout: 30_000 });
  await small.getByRole("button", { name: "Open lesson" }).click();
  await expect(
    page.getByRole("alert").getByRole("heading", { name: "Ready to dive in?" }),
  ).toBeVisible();
});

test("a lesson unpublished while it plays says it can't be loaded and offers to try again, instead of a loader", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("unpublished");
  await academy.giveCourse(learner, course);
  let tokenEnds = () => {};
  await refuseFromFourthPart(
    page,
    new Promise((resolve) => {
      tokenEnds = resolve;
    }),
  );
  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  // The third lesson is number 2 from here on: a token for "lesson 2" would
  // be for its video, and the CDN would refuse the one playing with it.
  await academy.unpublishLesson(course, 2);
  tokenEnds();

  await expect(
    page.getByRole("alert").getByRole("button", { name: "Try again" }),
  ).toBeVisible({ timeout: 30_000 });
  await expectNoVideo(page);
});

test("a learner whose new token is lost on the way is not told their access ended, and plays on when it comes", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("bad_line");
  await academy.giveCourse(learner, course);
  const renewals = await countRenewals(page);
  let badLine = true;
  let failed = 0;
  await page.route(/\/playback-token(?:\?|$)/u, async (route) => {
    if (!badLine) return route.fallback();
    failed += 1;
    // By turns a cut line, and a 403 that is not the academy's own: a
    // network's sign-in page, or a firewall's.
    if (failed % 2) return route.abort("connectionreset");
    await route.fulfill({
      status: 403,
      contentType: "text/html",
      body: "<h1>Sign in to this network</h1>",
    });
  });
  await refuseFirstTokenMidLesson(page);
  await openLesson(page, course, 2);
  await expectVideoToPlay(page);

  await expect.poll(() => failed, { timeout: 40_000 }).toBeGreaterThan(2);
  await expect(
    page.getByRole("heading", { name: "Ready to dive in?" }),
  ).toHaveCount(0);

  // The first token stays refused: only the new one plays the rest.
  badLine = false;
  await expectVideoToPlay(page, 9);
  expect(renewals.count).toBe(1);
});
