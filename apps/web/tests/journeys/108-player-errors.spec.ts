/**
 * What a learner gets when a lesson's video fails and comes back: "Try again"
 * plays it where it was, a returning connection resumes only what was
 * playing, a protected lesson waits for its key, and a player change the API
 * turned off leaves the lesson playing.
 */
import { readFileSync } from "node:fs";
import type { Page, Route } from "@playwright/test";
import { PLAYER_SWITCHES } from "@veolms/contracts/player-switches";

import { PORTS } from "./support/ports";
import {
  expect,
  expectVideoToPlay,
  openLesson,
  pauseVideo,
  test,
  videoPosition,
} from "./support/test";

const CDN = `http://127.0.0.1:${PORTS.cdn}`;

const oneLesson = { lessons: [{ preview: true }] };

/** The player's error card, by its way out. */
const tryAgain = (page: Page) =>
  page.getByRole("alert").getByRole("button", { name: "Try again" });

/**
 * The line to the lesson's video is lost for good at `lose`, while the learner
 * is in it. A line lost alone shows only the loader; the card comes when the
 * player has to load the lesson again meanwhile, so the third part (from 4 s,
 * held back until then) comes damaged, and nothing comes after it.
 */
async function losableLine(page: Page) {
  let gone = false;
  let lose = () => {};
  const losing = new Promise<void>((resolve) => {
    lose = resolve;
  });
  page.on("requestfinished", (request) => {
    if (request.url().includes("/segment_002.m4s")) gone = true;
  });
  const cdn = (url: URL) => url.origin === CDN;
  await page.route(cdn, async (route) => {
    const part = Number(
      /segment_00(\d)/u.exec(route.request().url())?.[1] ?? 0,
    );
    if (part >= 2) await losing;
    if (gone || part > 2) {
      return route.abort("connectionfailed").catch(() => undefined);
    }
    if (part < 2) return route.continue();
    const response = await route.fetch();
    const body = await response.body();
    body.fill(0x5a, body.indexOf("mdat") + 4);
    // The player may have given that request up and asked again meanwhile.
    await route.fulfill({ response, body }).catch(() => undefined);
  });

  return {
    /** Loses the line; returns where the video last stood before the card. */
    lose: async () => {
      let place = await videoPosition(page);
      lose();
      await expect
        .poll(
          async () => {
            place = (await videoPosition(page)) || place;
            return tryAgain(page).isVisible();
          },
          {
            message: "the error card shows",
            intervals: [100],
            timeout: 60_000,
          },
        )
        .toBe(true);
      await expect(
        page.getByRole("heading", { name: "Can't load the video" }),
      ).toBeVisible();
      return place;
    },
    bringBack: () => page.unroute(cdn),
  };
}

/** The browser hears that it is online again. */
async function connectionReturns(page: Page) {
  await page.context().setOffline(true);
  await page.context().setOffline(false);
}

/** Where the part `losableLine` damages ends. */
const DAMAGED_UNTIL = 6;

/**
 * Where the video stands once it is loaded again: where it was, `before`, or
 * just past the damaged part, which the player skips and says so; and up to
 * `playedOn` seconds further when it may already be playing.
 */
async function expectSamePlace(page: Page, before: number, playedOn = 3) {
  await expect(tryAgain(page)).toHaveCount(0);
  let place = 0;
  await expect
    .poll(async () => (place = await videoPosition(page)), {
      message: "the video is loaded again",
      intervals: [100],
      timeout: 30_000,
    })
    .toBeGreaterThan(0);
  expect(place, "it is where it was").toBeGreaterThan(before - 1);
  expect(place, "no more than the damaged part is skipped").toBeLessThan(
    Math.max(before, DAMAGED_UNTIL) + playedOn,
  );
  return place;
}

/** It plays without a press on Play (`expectVideoToPlay` would press it). */
function expectToPlayByItself(page: Page, past: number) {
  return expect
    .poll(() => videoPosition(page), {
      message: "it plays by itself",
      timeout: 30_000,
    })
    .toBeGreaterThan(past);
}

test("Try again on the player's error card plays the lesson on from where it was", async ({
  page,
  academy,
}) => {
  test.slow();
  const course = await academy.createCourse(oneLesson);
  const line = await losableLine(page);
  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 3);
  const before = await line.lose();

  await line.bringBack();
  await tryAgain(page).click();
  const place = await expectSamePlace(page, before);
  await expectToPlayByItself(page, place + 1);
});

test("a lesson that was playing when the connection was lost plays on by itself when it returns", async ({
  page,
  academy,
}) => {
  test.slow();
  const course = await academy.createCourse(oneLesson);
  const line = await losableLine(page);
  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 3);
  const before = await line.lose();

  await line.bringBack();
  await connectionReturns(page);
  const place = await expectSamePlace(page, before);
  await expectToPlayByItself(page, place + 1);
});

test("a lesson the learner had paused is there again when the connection returns, still paused", async ({
  page,
  academy,
}) => {
  test.slow();
  const course = await academy.createCourse(oneLesson);
  const line = await losableLine(page);
  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 1);
  await pauseVideo(page);
  // On to 40% (4.8 s), still paused: into the part that comes damaged.
  const timeline = page.getByRole("slider", { name: "Video timeline" });
  const { width, height } = (await timeline.boundingBox())!;
  await timeline.click({ position: { x: width * 0.4, y: height / 2 } });
  await expect.poll(() => videoPosition(page)).toBeGreaterThan(4);
  const before = await line.lose();

  await line.bringBack();
  await connectionReturns(page);
  const place = await expectSamePlace(page, before, 0.5);
  // Nothing to wait for: it must not start in this time.
  await page.waitForTimeout(3_000);
  expect(await videoPosition(page), "it stays paused").toBe(place);
  await expectVideoToPlay(page, place + 1);
});

// ------------------------------------------------------ a protected lesson

/** Made up for this test: the key `support/protected-video.mp4` is locked with. */
const TEST_KEY = {
  type: "temporary",
  keys: [
    {
      kty: "oct",
      kid: Buffer.from("00112233445566778899aabbccddeeff", "hex").toString(
        "base64url",
      ),
      k: Buffer.from("0f0e0d0c0b0a09080706050403020100", "hex").toString(
        "base64url",
      ),
    },
  ],
};

/**
 * 12 seconds of ffmpeg's `testsrc` (H.264, a key frame every 2 s), locked by
 * Shaka Packager with `--protection_scheme cenc --clear_lead 0
 * --segment_duration 2 --enable_raw_key_encryption`. The byte ranges in the
 * manifest are the file's start up to its `sidx` box, and that box.
 */
const PROTECTED_VIDEO = readFileSync(
  new URL("./support/protected-video.mp4", import.meta.url),
);
const PROTECTED_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:cenc="urn:mpeg:cenc:2013" xmlns:dashif="https://dashif.org/CPS" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" minBufferTime="PT2S" type="static" mediaPresentationDuration="PT12S">
  <Period id="0">
    <AdaptationSet contentType="video" mimeType="video/mp4" segmentAlignment="true" startWithSAP="1">
      <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="00112233-4455-6677-8899-aabbccddeeff"/>
      <ContentProtection schemeIdUri="urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e">
        <dashif:Laurl>${CDN}/protected/key</dashif:Laurl>
      </ContentProtection>
      <Representation id="180p" bandwidth="31316" codecs="avc1.42c00b" width="320" height="180" frameRate="12">
        <BaseURL>video.mp4</BaseURL>
        <SegmentBase indexRange="968-1071"><Initialization range="0-967"/></SegmentBase>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;

/**
 * Every lesson becomes a protected one; `answerKey` answers each request for
 * its key. Returns the number of those requests.
 */
async function protectLessons(
  page: Page,
  answerKey: (route: Route) => Promise<void>,
) {
  const keys = { asked: 0 };
  await page.route(/\/playback-bootstrap(?:\?|$)/u, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    delete body.data.inlinedMasterManifest;
    body.data.manifestUrl = `${CDN}/protected/lesson.mpd`;
    await route.fulfill({ response, json: body });
  });
  await page.route(`${CDN}/protected/**`, async (route) => {
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "*",
    };
    const request = route.request();
    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers });
    }
    const { pathname } = new URL(request.url());
    if (pathname.endsWith("/key")) {
      keys.asked += 1;
      return answerKey(route);
    }
    if (pathname.endsWith(".mpd")) {
      return route.fulfill({
        headers,
        contentType: "application/dash+xml",
        body: PROTECTED_MANIFEST,
      });
    }
    const range = /bytes=(\d+)-(\d*)/u.exec(request.headers().range ?? "");
    const from = Number(range?.[1] ?? 0);
    const to = Math.min(
      Number(range?.[2] || Infinity),
      PROTECTED_VIDEO.length - 1,
    );
    await route.fulfill({
      status: 206,
      headers: {
        ...headers,
        "Content-Range": `bytes ${from}-${to}/${PROTECTED_VIDEO.length}`,
      },
      contentType: "video/mp4",
      body: PROTECTED_VIDEO.subarray(from, to + 1),
    });
  });
  return keys;
}

const giveKey = (route: Route) =>
  route.fulfill({
    headers: { "Access-Control-Allow-Origin": "*" },
    json: TEST_KEY,
  });

test("a protected lesson whose key is refused says it can't be unlocked, asks for the key once, and plays by Try again when it is given", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse(oneLesson);
  let refused = true;
  const keys = await protectLessons(page, (route) =>
    refused
      ? route.fulfill({
          status: 403,
          headers: { "Access-Control-Allow-Origin": "*" },
          json: {},
        })
      : giveKey(route),
  );
  await openLesson(page, course, 1);

  await expect(
    page.getByRole("heading", { name: "This video can't be unlocked" }),
  ).toBeVisible({ timeout: 30_000 });
  expect(keys.asked, "a refused key is not asked for again").toBe(1);

  refused = false;
  await tryAgain(page).click();
  await expectToPlayByItself(page, 1);
  expect(keys.asked).toBe(2);
});

test("a protected lesson whose key comes late says it is unlocking, and plays with that one key", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse(oneLesson);
  let release = () => {};
  const seen = new Promise<void>((resolve) => {
    release = resolve;
  });
  const keys = await protectLessons(page, async (route) => {
    // A busy server: longer than the 8 s after which the player once dropped
    // the request and asked again.
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    await seen;
    // The player may have given that request up and asked again meanwhile.
    await giveKey(route).catch(() => undefined);
  });
  await openLesson(page, course, 1);

  // Opened by its address it waits for a press, without a loader.
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const unlocking = page.getByRole("status", { name: "Unlocking the video" });
  await expect(unlocking).toBeVisible({ timeout: 30_000 });
  release();
  await expect(unlocking).toHaveCount(0, { timeout: 40_000 });
  await expectToPlayByItself(page, 1);
  expect(keys.asked).toBe(1);
});

// ------------------------------------------- player changes turned off

test("a lesson plays with every player change turned off, and its late playlist is then asked for only once", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse(oneLesson);
  // The answer of an API with all of them in PLAYER_SWITCHES_OFF.
  await page.route(/\/playback-bootstrap(?:\?|$)/u, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.playerSwitchesOff = PLAYER_SWITCHES;
    await route.fulfill({ response, json: body });
  });
  // Left on, `silentPlaylistAskedAgain` asks a second time after 2 s.
  let asked = 0;
  await page.route(/\/360p\.m3u8/u, async (route) => {
    asked += 1;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    await route.continue().catch(() => undefined);
  });

  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  expect(asked).toBe(1);
});
