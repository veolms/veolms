/**
 * A lesson's video is fetched with an access token that lives some minutes.
 * The learner never notices: a new one comes before the old one ends, and
 * also when the CDN refuses the one they have. Nothing else asks for one.
 */
import type { Page, Route } from "@playwright/test";

import { expect, expectVideoToPlay, openLesson, test } from "./support/test";

const tokenOf = (route: Route) =>
  new URL(route.request().url()).searchParams.get("t");

/** Counts the new tokens the page asks for; each takes `delayMs` to come. */
async function countRenewals(page: Page, delayMs = 0) {
  const renewals = { count: 0 };
  await page.route(/\/playback-token(?:\?|$)/u, async (route) => {
    renewals.count += 1;
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    await route.continue().catch(() => undefined);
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
