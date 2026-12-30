/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import type { VideoSource } from "../../../core/types";
import { PlayerController } from "../../../react/PlayerController";
import { rememberedLowerHeight, rememberLowerHeight } from "../decodeLadder";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

/** A lesson at 1080p on a phone, with a hand on what the browser refuses. */
async function lessonOnPhone(
  t: TestContext,
  id: string,
  source: Partial<VideoSource> = {},
) {
  installFakeElementClasses();
  const shaka = createFakeShaka();
  const high = { id: 1, height: 1080, active: true };
  const low = { id: 2, height: 720, active: false };
  shaka.tracks.push(high, low);
  const engine = new ShakaVideoEngine({
    runtimeLoader: shaka.runtimeLoader(),
  });
  const controller = new PlayerController(engine);
  t.after(() => controller.destroy());
  const notices: string[] = [];
  engine.on("playbacknotice", ({ title }) => notices.push(title));
  const media = new FakeMedia();
  await controller.attachMedia(media.asVideo());
  await controller.load({
    source: { id, src: `https://x.test/${id}.mpd`, ...source },
  });

  const refuseAhead = async (time: number, bufferedTo: number) => {
    media.currentTime = time;
    Object.assign(media, {
      buffered: { length: 1, start: () => 0, end: () => bufferedTo },
      error: {
        code: 3,
        message: "CHUNK_DEMUXER_ERROR_APPEND_FAILED: prepare video sample",
      },
    });
    media.dispatchEvent(new Event("error"));
    Object.assign(media, { error: null });
    await sleep(50);
  };
  const playOn = async (time: number) => {
    media.currentTime = time;
    media.dispatchEvent(new Event("seeking"));
    await sleep(50);
  };
  const plays = (track: typeof high) => {
    high.active = track === high;
    low.active = track === low;
  };
  return {
    shaka,
    media,
    controller,
    notices,
    high,
    low,
    refuseAhead,
    playOn,
    plays,
  };
}

const locked: Partial<VideoSource> = {
  drm: { widevine: { licenseUrl: "https://x.test/key" } },
};

/** The same lesson on a computer, where the test out of sight may run. */
async function lessonOnComputer(
  t: TestContext,
  id: string,
  source: Partial<VideoSource> = {},
) {
  const saved = new Map<string, string>();
  const page: Record<string, unknown> = {
    MediaSource: { isTypeSupported: () => true },
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    },
  };
  const globals = globalThis as Record<string, unknown>;
  const before = Object.keys(page).map((key) => [key, globals[key]] as const);
  Object.assign(globals, page);
  Object.assign(window, { matchMedia: () => ({ matches: true }) });
  t.after(() => {
    for (const [key, value] of before) {
      if (value === undefined) delete globals[key];
      else globals[key] = value;
    }
    delete (window as { matchMedia?: unknown }).matchMedia;
  });
  const lesson = await lessonOnPhone(t, id, source);
  const segments = {
    find: (time: number) => Math.floor(time / 5),
    get: (position: number) => ({
      startTime: position * 5,
      endTime: position * 5 + 5,
      getUris: () => [`https://x.test/1080/${position}.m4s`],
    }),
  };
  lesson.shaka.players[0]!.getManifest = () =>
    ({
      variants: [
        {
          id: 1,
          video: {
            height: 1080,
            codecs: "avc1.640028",
            mimeType: "video/mp4",
            encrypted: source.drm !== undefined,
            segmentIndex: segments,
          },
        },
      ],
    }) as never;
  const failAt = async (time: number) => {
    lesson.media.currentTime = time;
    Object.assign(lesson.media, {
      error: { code: 3, message: "PIPELINE_ERROR_DECODE: video decode error" },
    });
    lesson.media.dispatchEvent(new Event("error"));
    Object.assign(lesson.media, { error: null });
    await sleep(50);
  };
  /** Shaka leaves a quality above the limit out of its list. */
  const heldAt = (height: number) => {
    const all = [lesson.high, lesson.low];
    lesson.shaka.tracks.splice(
      0,
      2,
      ...all.filter((track) => track.height <= height),
    );
    lesson.plays(height < 1080 ? lesson.low : lesson.high);
  };
  const menu = () =>
    lesson.controller.engine
      .getSnapshot()
      .qualities.map(
        ({ label, limited }) => `${label}${limited ? " limited" : ""}`,
      );
  return { ...lesson, failAt, heldAt, menu };
}

describe("decode-error ladder where no background test can run", () => {
  // A phone: no precise pointer (and iPhone has no MediaSource).
  it("goes back up once, after the bad part, and stays lower if it fails again", async () => {
    installFakeElementClasses();
    const shaka = createFakeShaka();
    shaka.tracks.push(
      { id: 1, height: 1080, active: true },
      { id: 2, height: 720, active: false },
    );
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    const notices: string[] = [];
    engine.on("playbacknotice", ({ title }) => notices.push(title));
    const media = new FakeMedia();
    await controller.attachMedia(media.asVideo());
    await controller.load({
      source: { id: "lesson-1", src: "https://x.test/1.mpd" },
    });

    const failAt = async (time: number) => {
      media.currentTime = time;
      Object.assign(media, {
        error: { code: 3, message: "PIPELINE_ERROR_DECODE" },
      });
      media.dispatchEvent(new Event("error"));
      Object.assign(media, { error: null });
      await sleep(50);
    };
    const playOn = async (time: number) => {
      media.currentTime = time;
      media.dispatchEvent(new Event("seeking"));
      await sleep(50);
    };

    await failAt(10);
    await playOn(30);
    assert.deepEqual(notices, ["Playback problem at 1080p", "Back to 1080p"]);
    assert.deepEqual(shaka.configs.at(-1), {
      restrictions: { maxHeight: Infinity },
    });

    await sleep(2_600); // Past the window a second report counts as the same.
    await failAt(100);
    await playOn(130);
    assert.deepEqual(notices.slice(2), ["Staying at 720p for this lesson"]);
    await controller.destroy();
  });

  // The browser refuses such a part as it is fetched, ahead of the video.
  it("goes back up once too when the bad parts are found ahead of the video", async (t) => {
    const { shaka, notices, high, low, refuseAhead, playOn, plays } =
      await lessonOnPhone(t, "lesson-2");

    await refuseAhead(10, 20);
    await playOn(18);
    plays(low);
    await playOn(30);
    assert.deepEqual(notices, ["Playback problem at 1080p", "Back to 1080p"]);

    plays(high);
    await sleep(2_600); // Past the window a second report counts as the same.
    await refuseAhead(32, 40);
    await playOn(38);
    plays(low);
    await playOn(50);
    assert.deepEqual(notices.slice(2), ["Staying at 720p for this lesson"]);
    assert.deepEqual(shaka.configs.at(-1), {
      restrictions: { maxHeight: 720 },
    });
  });

  it("does not take one bad part for two when the learner jumps into it and back", async (t) => {
    const { media, notices, high, low, refuseAhead, playOn, plays } =
      await lessonOnPhone(t, "lesson-3");

    // Too far ahead to be dealt with yet.
    await refuseAhead(10, 60);
    await sleep(2_600);
    // Into that part, where it fails again.
    media.currentTime = 60.2;
    Object.assign(media, {
      error: { code: 3, message: "PIPELINE_ERROR_DECODE" },
    });
    media.dispatchEvent(new Event("error"));
    Object.assign(media, { error: null });
    await sleep(50);
    plays(low);
    await playOn(80);
    const met = ["Playback problem at 1080p", "Back to 1080p"];
    assert.deepEqual(notices, met);

    plays(high);
    await playOn(50);
    assert.deepEqual(notices, met);
  });
});

describe("decode-error ladder when the background test has no answer", () => {
  it("goes back up once in a locked lesson on a computer, and a second failure stays lower", async (t) => {
    const { shaka, notices, failAt, playOn } = await lessonOnComputer(
      t,
      "locked-1",
      locked,
    );

    await failAt(10);
    await playOn(12);
    assert.deepEqual(notices, ["Playback problem at 1080p"]);
    await playOn(30);
    assert.deepEqual(notices, ["Playback problem at 1080p", "Back to 1080p"]);
    assert.deepEqual(shaka.configs.at(-1), {
      restrictions: { maxHeight: Infinity },
    });

    await sleep(2_600); // Past the window a second report counts as the same.
    await failAt(100);
    await playOn(130);
    await playOn(160);
    assert.deepEqual(notices.slice(2), ["Staying at 720p for this lesson"]);
  });

  it("goes back up once when the test ends without one", async (t) => {
    const { notices, failAt, playOn } = await lessonOnComputer(t, "open-1");
    Object.assign(MediaSource, { isTypeSupported: () => false });

    await failAt(10);
    await playOn(30);
    assert.deepEqual(notices, ["Playback problem at 1080p", "Back to 1080p"]);
  });

  it("an answer that comes after the lesson changed says nothing about the next", async (t) => {
    const { shaka, controller, notices, failAt, playOn } =
      await lessonOnComputer(t, "open-2");
    let answer = () => {};
    const realFetch = globalThis.fetch;
    t.after(() => (globalThis.fetch = realFetch));
    globalThis.fetch = () =>
      new Promise((_, reject) => {
        answer = () => reject(new Error("too late"));
      });
    await failAt(10);
    await playOn(30);

    rememberLowerHeight("open-3", 720);
    await controller.load({
      source: { id: "open-3", src: "https://x.test/open-3.mpd" },
    });
    const limits = () =>
      shaka.configs.filter((config) => "restrictions" in config).at(-1);
    assert.deepEqual(limits(), { restrictions: { maxHeight: 720 } });
    answer();
    await sleep(50);
    assert.deepEqual(limits(), { restrictions: { maxHeight: 720 } });
    assert.deepEqual(notices, ["Playback problem at 1080p"]);
  });
});

describe("qualities the decode-error ladder holds back", () => {
  it("stay in the list, and picking one lifts the limit", async (t) => {
    const lesson = await lessonOnComputer(t, "locked-2", locked);
    const { shaka, controller, notices, failAt, playOn, heldAt, menu } = lesson;
    const details: (string | undefined)[] = [];
    controller.engine.on("playbacknotice", ({ detail }) =>
      details.push(detail),
    );
    // As Shaka does: the list follows the limit.
    shaka.hooks.load = () => heldAt(720);

    await failAt(10);
    assert.deepEqual(menu(), ["720p", "1080p limited"]);
    shaka.hooks.load = () => heldAt(1080);
    await playOn(30);
    assert.deepEqual(menu(), ["1080p", "720p"]);

    await sleep(2_600); // Past the window a second report counts as the same.
    shaka.hooks.load = () => heldAt(720);
    await failAt(100);
    assert.equal(notices.at(-1), "Staying at 720p for this lesson");
    assert.equal(details.at(-1), "Pick 1080p in Quality to try it again.");
    assert.deepEqual(menu(), ["720p", "1080p limited"]);
    assert.equal(rememberedLowerHeight("locked-2"), 720);

    shaka.hooks.load = () => heldAt(1080);
    const limited = controller.engine
      .getSnapshot()
      .qualities.find((quality) => quality.limited);
    controller.selectQuality(limited!.id);
    await sleep(50);
    assert.deepEqual(menu(), ["1080p", "720p"]);
    assert.equal(controller.engine.getSnapshot().autoQuality, false);
    assert.equal(rememberedLowerHeight("locked-2"), null);

    // It fails again: lower again, by itself no more than that.
    shaka.hooks.load = () => heldAt(720);
    await sleep(2_600);
    await failAt(200);
    await playOn(230);
    assert.equal(notices.at(-1), "Staying at 720p for this lesson");
    assert.deepEqual(menu(), ["720p", "1080p limited"]);
  });

  it("are listed on the next visit too", async (t) => {
    const { shaka, controller, heldAt, menu } = await lessonOnComputer(
      t,
      "locked-3",
      locked,
    );
    rememberLowerHeight("locked-4", 720, [1080]);
    shaka.hooks.load = () => heldAt(720);
    await controller.load({
      source: { id: "locked-4", src: "https://x.test/locked-4.mpd", ...locked },
    });
    assert.deepEqual(menu(), ["720p", "1080p limited"]);
  });
});
