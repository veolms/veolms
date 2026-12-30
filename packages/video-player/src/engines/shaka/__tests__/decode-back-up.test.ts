/// <reference types="node" />
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it, type TestContext } from "node:test";

import type { VideoSource } from "../../../core/types";
import { PlayerController } from "../../../react/PlayerController";
import { resetVideoCodecChoiceForTests } from "../codec-choice";
import { rememberedLowerHeight, rememberLowerHeight } from "../decodeLadder";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

// Shaka's own build loads with the page's names on the global object; the
// engine under test gets the stand-in page back.
const globals = globalThis as unknown as Record<string, unknown>;
const page = globals.window;
globals.window = globalThis;
globals.self ??= globalThis;
const realShaka = createRequire(import.meta.url)("shaka-player") as {
  media: Record<
    "InitSegmentReference" | "SegmentReference",
    new (...values: unknown[]) => { getUris(): string[] }
  >;
};
globals.window = page;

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
  return { ...lesson, saved, segments, failAt, heldAt, menu };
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

describe("the way back up waits for a quiet moment", () => {
  /** Holds the test's downloads until `answer`. */
  function heldFetch(t: TestContext) {
    const realFetch = globalThis.fetch;
    t.after(() => (globalThis.fetch = realFetch));
    const held: ((lineDown: boolean) => void)[] = [];
    let tests = 0;
    globalThis.fetch = (input) => {
      if (/init\.mp4|\/1080\/\d+\.m4s/u.test(String(input))) tests += 1;
      return new Promise((resolve, reject) =>
        held.push((lineDown) =>
          lineDown
            ? reject(new TypeError("Failed to fetch"))
            : resolve(new Response(null, { status: 404 })),
        ),
      );
    };
    return {
      asked: () => tests,
      async answer(lineDown = false) {
        for (const settle of held.splice(0)) settle(lineDown);
        await sleep(50);
      },
    };
  }
  const online = (value: boolean) =>
    Object.defineProperty(navigator, "onLine", { value, configurable: true });
  const loads = (shaka: ReturnType<typeof createFakeShaka>) =>
    shaka.log.filter((line) => line.startsWith("load ")).length;
  const BACK = "Back to 1080p";

  it("does nothing while the lesson is being loaded again, and looks again after", async (t) => {
    const lesson = await lessonOnComputer(t, "busy-1");
    const { shaka, media, notices, controller, failAt, playOn } = lesson;
    const test = heldFetch(t);
    shaka.hooks.load = () => lesson.heldAt(720);
    await failAt(10);
    await playOn(30);
    assert.ok(test.asked() > 0);

    const finish: (() => void)[] = [];
    shaka.hooks.load = () => new Promise<void>((done) => finish.push(done));
    const { source } = controller.engine.getSnapshot();
    const loading = controller.engine.load(source!, { startTime: 30 });
    await sleep(20);
    media.currentTime = 0;
    const before = loads(shaka);
    await test.answer();
    for (const done of finish) done();
    await loading;
    await sleep(50);
    assert.equal(loads(shaka), before + 1);
    assert.ok(!notices.includes(BACK));

    shaka.hooks.load = () => lesson.heldAt(1080);
    await playOn(31);
    await test.answer();
    assert.ok(notices.includes(BACK));
  });

  it("keeps what is loaded while the browser is offline", async (t) => {
    const lesson = await lessonOnComputer(t, "line-1", locked);
    const { shaka, notices, failAt, playOn } = lesson;
    t.after(() => delete (navigator as { onLine?: unknown }).onLine);
    shaka.hooks.load = () => lesson.heldAt(720);
    await failAt(10);
    const before = loads(shaka);
    online(false);
    await playOn(30);
    assert.equal(loads(shaka), before);
    assert.ok(!notices.includes(BACK));
    online(true);
    shaka.hooks.load = () => lesson.heldAt(1080);
    await playOn(31);
    assert.ok(notices.includes(BACK));
  });

  it("takes a test cut off by the line for no answer only once the line is back", async (t) => {
    const lesson = await lessonOnComputer(t, "line-2");
    const { shaka, notices, failAt, playOn } = lesson;
    const test = heldFetch(t);
    await failAt(10);
    await playOn(30);
    await test.answer(true);
    await playOn(31);
    assert.ok(!notices.includes(BACK));
    shaka.players[0]!.listeners.get("segmentappended")!({});
    await playOn(32);
    // Cut off again though the video's own parts arrive: no answer.
    await test.answer(true);
    assert.ok(notices.includes(BACK));
  });

  it("tests twice at most on a line that keeps dropping, and still goes back up", async (t) => {
    const lesson = await lessonOnComputer(t, "line-3");
    const { notices, failAt, playOn } = lesson;
    t.after(() => delete (navigator as { onLine?: unknown }).onLine);
    const test = heldFetch(t);
    await failAt(10);
    await playOn(30);
    const oneTest = test.asked();
    assert.ok(oneTest > 0);
    for (let drop = 0; drop < 3; drop += 1) {
      online(false);
      const told = notices.length;
      await test.answer(true);
      await playOn(30.5 + drop);
      assert.equal(notices.length, told);
      online(true);
      await playOn(31 + drop);
    }
    assert.equal(test.asked(), oneTest * 2);
    assert.equal(notices.filter((one) => one === BACK).length, 1);
  });

  it("a test that ended by itself while the line was down was not cut off", async (t) => {
    const lesson = await lessonOnComputer(t, "line-4");
    const { shaka, notices, failAt, playOn } = lesson;
    t.after(() => delete (navigator as { onLine?: unknown }).onLine);
    const test = heldFetch(t);
    await failAt(10);
    await playOn(30);
    online(false);
    await test.answer();
    online(true);
    await playOn(31);
    // The first cut: waits for the video's own parts, as ever.
    await test.answer(true);
    await playOn(32);
    assert.ok(!notices.includes(BACK));
    shaka.players[0]!.listeners.get("segmentappended")!({});
    await playOn(33);
    await test.answer(true);
    assert.ok(notices.includes(BACK));
  });

  it("goes back up offline in a lesson kept on the device", async (t) => {
    const lesson = await lessonOnComputer(t, "device-1", locked);
    const { segments, notices, failAt, playOn } = lesson;
    t.after(() => delete (navigator as { onLine?: unknown }).onLine);
    const get = segments.get;
    segments.get = (position) => ({
      ...get(position),
      getUris: () => [`veo-offline:1080/${position}`],
    });
    await failAt(10);
    online(false);
    await playOn(30);
    assert.ok(notices.includes(BACK));
  });

  it("leaves a lower quality picked by hand meanwhile, and Auto when it is chosen", async (t) => {
    const lesson = await lessonOnComputer(t, "pick-1", locked);
    const { shaka, controller, notices, failAt, playOn, plays } = lesson;
    const taken: number[] = [];
    Object.assign(shaka.players[0]!, {
      selectVariantTrack: (track: { id: number }) => taken.push(track.id),
    });
    const { engine } = controller;
    const id = (height: number) =>
      engine.getSnapshot().qualities.find((one) => one.height === height)!.id;
    engine.selectQuality(id(1080));
    await failAt(10);
    plays(lesson.low);
    engine.selectQuality(id(720));
    await playOn(30);
    assert.equal(taken.at(-1), 2);
    assert.ok(!notices.includes(BACK));

    engine.enableAutoQuality();
    await playOn(31);
    assert.equal(engine.getSnapshot().autoQuality, true);
    assert.ok(notices.includes(BACK));
  });

  it("Auto chosen after a hand pick stays Auto on the way back up", async (t) => {
    const lesson = await lessonOnComputer(t, "pick-2", locked);
    const { engine } = lesson.controller;
    engine.selectQuality(engine.getSnapshot().qualities[0]!.id);
    await lesson.failAt(10);
    engine.enableAutoQuality();
    await lesson.playOn(30);
    assert.equal(engine.getSnapshot().autoQuality, true);
  });

  it("does not say Auto is back at a quality its line or limit keeps it from", async (t) => {
    const slow = await lessonOnComputer(t, "auto-1", locked);
    Object.assign(slow.high, { bandwidth: 3_000_000 });
    Object.assign(slow.shaka.players[0]!, {
      getStats: () => ({ estimatedBandwidth: 1_000_000 }),
    });
    await slow.failAt(10);
    await slow.playOn(30);
    assert.ok(!slow.notices.includes(BACK));
    const limits = slow.shaka.configs.filter((one) => "restrictions" in one);
    assert.deepEqual(limits.at(-1), { restrictions: { maxHeight: Infinity } });
  });

  it("nor when that quality has left the list meanwhile", async (t) => {
    const slow = await lessonOnComputer(t, "auto-2", locked);
    Object.assign(slow.high, { bandwidth: 3_000_000 });
    Object.assign(slow.shaka.players[0]!, {
      getStats: () => ({ estimatedBandwidth: 1_000_000 }),
    });
    slow.shaka.hooks.load = () => slow.heldAt(720);
    await slow.failAt(10);
    await slow.playOn(30);
    assert.ok(!slow.notices.includes(BACK));
    const limits = slow.shaka.configs.filter((one) => "restrictions" in one);
    assert.deepEqual(limits.at(-1), { restrictions: { maxHeight: Infinity } });
  });
});

describe("a known bad piece met again from its middle", () => {
  it("is played lower, and does not cost the lesson its quality", async (t) => {
    const lesson = await lessonOnComputer(t, "middle-1", locked);
    const { shaka, notices, failAt, playOn } = lesson;
    await failAt(12);
    await playOn(30);
    const met = ["Playback problem at 1080p", "Back to 1080p"];
    assert.deepEqual(notices, met);

    const limit = () =>
      shaka.configs.filter((one) => "restrictions" in one).at(-1);
    await playOn(12);
    assert.deepEqual(limit(), { restrictions: { maxHeight: 720 } });
    lesson.plays(lesson.low);
    await playOn(30);
    assert.deepEqual(limit(), { restrictions: { maxHeight: Infinity } });
    assert.deepEqual(notices, met);
    assert.equal(rememberedLowerHeight("middle-1"), null);
  });

  it("is skipped when every quality failed there, and left alone past it", async (t) => {
    const lesson = await lessonOnComputer(t, "middle-2", locked);
    const { media, notices, failAt, playOn } = lesson;
    await failAt(10);
    lesson.plays(lesson.low);
    await sleep(2_600); // Past the window a second report counts as the same.
    await failAt(10);
    const skips = () => notices.filter((one) => one.startsWith("Skipped"));
    assert.equal(skips().length, 1);

    await playOn(12);
    assert.equal(media.currentTime, 15.1);
    assert.equal(skips().length, 2);
    await playOn(15.1);
    await playOn(16);
    assert.equal(media.currentTime, 16);
    assert.equal(skips().length, 2);
  });
});

it("a limit saved before the held back qualities were saved with it is forgotten", async (t) => {
  const { saved } = await lessonOnComputer(t, "old-1");
  saved.set(
    "veolms.lowerQualityLessons",
    JSON.stringify({ "old-1": { height: 720, at: Date.now() } }),
  );
  assert.equal(rememberedLowerHeight("old-1"), null);
});

describe("the background test's init file", () => {
  it("is the one the manifest names for that segment", async (t) => {
    const { segments, failAt, playOn } = await lessonOnComputer(t, "open-4");
    const { InitSegmentReference, SegmentReference } = realShaka.media;
    const init = new InitSegmentReference(
      () => ["https://x.test/1080/init-p000.m4s"],
      0,
      null,
    );
    segments.get = (position) =>
      new SegmentReference(
        position * 5,
        position * 5 + 5,
        () => [`https://x.test/1080/${position}.m4s`],
        0,
        null,
        init,
        0,
        0,
        Infinity,
      ) as unknown as ReturnType<typeof segments.get>;
    const asked: string[] = [];
    const realFetch = globalThis.fetch;
    t.after(() => (globalThis.fetch = realFetch));
    globalThis.fetch = async (input) => {
      asked.push(String(input));
      throw new Error("far enough");
    };

    await failAt(10);
    await playOn(30);
    assert.equal(asked[0], "https://x.test/1080/init-p000.m4s");
    assert.match(asked[1]!, /\/1080\/\d+\.m4s$/u);
  });
});

describe("a decode error Shaka tells of while the lesson is loaded again for it", () => {
  const WORDS = "PIPELINE_ERROR_DECODE: video decode error";

  async function lessonBeingMended(t: TestContext, id: string) {
    const lesson = await lessonOnComputer(t, id, locked);
    const { shaka, controller, media } = lesson;
    const runtime = (await shaka.runtimeLoader()()) as unknown as {
      util: { Error: { Category: Record<string, number> } };
    };
    runtime.util.Error.Category.MEDIA = 3;
    const cards: string[] = [];
    controller.engine.on("snapshotchange", ({ error }) => {
      if (error && cards.at(-1) !== error.code) cards.push(error.code);
    });
    let finish = () => {};
    shaka.hooks.load = () => new Promise<void>((resolve) => (finish = resolve));
    await lesson.failAt(40);
    assert.equal(controller.engine.getSnapshot().lifecycle, "loading");
    const shakaReports = () =>
      shaka.players[0]!.listeners.get("error")!({
        detail: { code: 3016, severity: 2, category: 3, data: [3, 0, WORDS] },
      });
    return { ...lesson, media, cards, shakaReports, finish: () => finish() };
  }

  it("shows no card", async (t) => {
    const lesson = await lessonBeingMended(t, "told-late");
    lesson.shakaReports();
    lesson.finish();
    await sleep(20);
    assert.deepEqual(lesson.cards, []);
    assert.equal(lesson.controller.engine.getSnapshot().lifecycle, "ready");
  });

  it("still shows one for a failure of the new load itself", async (t) => {
    const lesson = await lessonBeingMended(t, "told-new");
    Object.assign(lesson.media, { error: { code: 3, message: WORDS } });
    lesson.media.dispatchEvent(new Event("error"));
    assert.deepEqual(lesson.cards, ["MEDIA_ERR_DECODE"]);
    lesson.finish();
  });
});

describe("a sound output that fails", () => {
  const WORDS = "AUDIO_RENDERER_ERROR: audio render error";

  async function lessonWithSound(t: TestContext, id: string) {
    const lesson = await lessonOnComputer(t, id);
    const { shaka, controller, media, high, low } = lesson;
    const runtime = (await shaka.runtimeLoader()()) as unknown as {
      util: { Error: { Category: Record<string, number> } };
    };
    runtime.util.Error.Category.MEDIA = 3;
    Object.assign(high, { videoCodec: "av01.0.08M.08" });
    Object.assign(low, { videoCodec: "av01.0.08M.08" });
    lesson.saved.set(
      "veolms.videoCodec",
      JSON.stringify({ choice: "av1", reason: "hardware", at: Date.now() }),
    );
    resetVideoCodecChoiceForTests();
    t.after(() => resetVideoCodecChoiceForTests());
    const starts: unknown[] = [];
    const player = shaka.players[0]!;
    const load = player.load.bind(player);
    Object.assign(player, {
      load: (asset: unknown, startTime: unknown) => {
        starts.push(startTime);
        return load(asset);
      },
    });
    const told: string[] = [];
    controller.engine.on("error", ({ error }) =>
      told.push(`${error.code}${error.fatal ? " fatal" : ""}`),
    );
    const soundFails = async (time: number) => {
      media.currentTime = time;
      Object.assign(media, { error: { code: 3, message: WORDS } });
      media.dispatchEvent(new Event("error"));
      Object.assign(media, { error: null });
      await sleep(50);
    };
    /** Shaka's own report of the element's error, which comes after it. */
    const shakaReports = async () => {
      player.listeners.get("error")!({
        detail: { code: 3016, severity: 2, category: 3, data: [3, 0, WORDS] },
      });
      await sleep(50);
    };
    /** Nothing says the video, its place or its codec is bad. */
    const nothingBlamed = () => {
      assert.equal(lesson.saved.get("veolms.av1FailedLessons"), undefined);
      assert.equal(lesson.saved.get("veolms.lowerQualityLessons"), undefined);
      assert.deepEqual(lesson.notices, []);
      for (const { restrictions } of shaka.configs) {
        if (restrictions)
          assert.deepEqual(restrictions, { maxHeight: Infinity });
      }
    };
    const error = () => controller.engine.getSnapshot().error?.code ?? null;
    return {
      ...lesson,
      starts,
      told,
      soundFails,
      shakaReports,
      nothingBlamed,
      error,
    };
  }

  it("is loaded once more at the same place, then has its own card", async (t) => {
    const lesson = await lessonWithSound(t, "sound-1");

    await lesson.soundFails(40);
    assert.deepEqual(lesson.starts, [40]);
    assert.equal(lesson.error(), null);
    lesson.nothingBlamed();

    await lesson.soundFails(41);
    assert.deepEqual(lesson.starts, [40]);
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");
    // Shaka's report of the same failure does not take the card's place.
    await lesson.shakaReports();
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");
    assert.deepEqual(lesson.told, [
      "MEDIA_ERR_DECODE",
      "SOUND_OUTPUT_FAILED fatal",
    ]);
    lesson.nothingBlamed();

    // Try again: the lesson, and one more load by itself.
    await lesson.controller.engine.load(
      { id: "sound-1", src: "https://x.test/sound-1.mpd" },
      { startTime: 41 },
    );
    assert.equal(lesson.error(), null);
    await lesson.soundFails(50);
    assert.deepEqual(lesson.starts, [40, 41, 50]);
    await lesson.soundFails(51);
    assert.deepEqual(lesson.starts, [40, 41, 50]);
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");
  });

  it("is not taken for two when Shaka tells of it after the video element", async (t) => {
    const lesson = await lessonWithSound(t, "sound-2");
    await lesson.soundFails(40);
    await lesson.shakaReports();
    // Shaka's own mending may have stopped the new load: the same once more.
    assert.deepEqual(lesson.starts, [40, 40]);
    await lesson.shakaReports();
    assert.deepEqual(lesson.starts, [40, 40]);
    assert.equal(lesson.error(), null);
    lesson.nothingBlamed();
  });

  it("is one failure too when Shaka tells of it before the video element", async (t) => {
    const lesson = await lessonWithSound(t, "sound-6");
    const { media } = lesson;
    media.currentTime = 40;
    Object.assign(media, { error: { code: 3, message: WORDS } });
    const told = lesson.shakaReports();
    // Listeners of one event: the reload has begun in between.
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    assert.equal(lesson.controller.engine.getSnapshot().lifecycle, "loading");
    media.dispatchEvent(new Event("error"));
    Object.assign(media, { error: null });
    await told;
    assert.deepEqual(lesson.starts, [40]);
    assert.equal(lesson.error(), null);
    assert.deepEqual(lesson.told, ["SHAKA_3016"]);
    lesson.nothingBlamed();
  });

  it("is loaded once more again after a minute of good playback", async (t) => {
    const realInterval = window.setInterval;
    t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
    Object.assign(window, { setInterval: globalThis.setInterval });
    t.after(() => Object.assign(window, { setInterval: realInterval }));
    const lesson = await lessonWithSound(t, "sound-7");
    const { media } = lesson;
    media.requestVideoFrameCallback = () => 0;
    const play = (seconds: number) => {
      media.paused = false;
      for (let second = 0; second < seconds; second += 1) {
        media.currentTime += 1;
        t.mock.timers.tick(1_000);
      }
    };
    await lesson.soundFails(40);
    // Time that passes in a pause proves nothing.
    media.paused = true;
    t.mock.timers.tick(90_000);
    play(61);
    await lesson.soundFails(200);
    assert.deepEqual(lesson.starts, [40, 200]);
    assert.equal(lesson.error(), null);

    media.paused = true;
    t.mock.timers.tick(90_000);
    play(30);
    await lesson.soundFails(240);
    assert.deepEqual(lesson.starts, [40, 200]);
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");
  });

  it("is loaded again three times in a lesson at most, however long it played between", async (t) => {
    const realInterval = window.setInterval;
    t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
    Object.assign(window, { setInterval: globalThis.setInterval });
    t.after(() => Object.assign(window, { setInterval: realInterval }));
    const lesson = await lessonWithSound(t, "sound-8");
    const { media } = lesson;
    media.requestVideoFrameCallback = () => 0;
    const failsAfterAMinute = async (time: number) => {
      media.paused = false;
      for (let second = 0; second < 61; second += 1) {
        media.currentTime += 1;
        t.mock.timers.tick(1_000);
      }
      await lesson.soundFails(time);
    };
    for (const time of [100, 200, 300]) await failsAfterAMinute(time);
    assert.deepEqual(lesson.starts, [100, 200, 300]);
    assert.equal(lesson.error(), null);
    await failsAfterAMinute(400);
    assert.deepEqual(lesson.starts, [100, 200, 300]);
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");

    // Try again starts over.
    await lesson.controller.engine.load(
      { id: "sound-8", src: "https://x.test/sound-8.mpd" },
      { startTime: 400 },
    );
    await failsAfterAMinute(500);
    assert.deepEqual(lesson.starts, [100, 200, 300, 400, 500]);
    assert.equal(lesson.error(), null);
  });

  it("keeps the quality picked by hand", async (t) => {
    const lesson = await lessonWithSound(t, "sound-3");
    const { engine } = lesson.controller;
    const picked = engine
      .getSnapshot()
      .qualities.find((quality) => quality.height === 720)!;
    engine.selectQuality(picked.id);
    lesson.plays(lesson.low);
    await lesson.soundFails(40);
    assert.deepEqual(lesson.starts, [40]);
    const { autoQuality, selectedQualityId } = engine.getSnapshot();
    assert.equal(autoQuality, false);
    assert.equal(selectedQualityId, picked.id);
  });

  it("shows the card when the load itself meets it", async (t) => {
    const lesson = await lessonWithSound(t, "sound-5");
    let failed = false;
    lesson.shaka.hooks.load = () => {
      failed = true;
      Object.assign(lesson.media, { error: { code: 3, message: WORDS } });
      lesson.media.dispatchEvent(new Event("error"));
      Object.assign(lesson.media, { error: null });
      throw new Error("the element is in error");
    };
    await lesson.soundFails(40);
    assert.ok(failed);
    assert.deepEqual(lesson.starts, [40]);
    assert.equal(lesson.error(), "SOUND_OUTPUT_FAILED");
    lesson.nothingBlamed();
  });

  /**
   * As in Chrome: the element plays and stops with its events, and Shaka puts
   * a new media source on it after a failure, which plays on if the element
   * was playing when Shaka heard of the failure.
   */
  async function lessonThatShakaMends(t: TestContext, id: string) {
    const lesson = await lessonWithSound(t, id);
    const { media } = lesson;
    Object.assign(document, {
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    lesson.controller.activate();
    const cards: (string | null)[] = [];
    lesson.controller.engine.on("snapshotchange", ({ error }) => {
      const now = error?.code ?? null;
      if (now !== (cards.at(-1) ?? null)) cards.push(now);
    });
    media.play = async () => {
      if (!media.paused) return;
      media.paused = false;
      media.dispatchEvent(new Event("play"));
      media.dispatchEvent(new Event("playing"));
    };
    media.pause = () => {
      if (media.paused) return;
      media.paused = true;
      media.dispatchEvent(new Event("pause"));
    };
    lesson.shaka.hooks.load = () => {
      media.paused = true;
    };
    const fails = async (time: number, first: "element" | "shaka") => {
      media.currentTime = time;
      Object.assign(media, { error: { code: 3, message: WORDS } });
      let playing = !media.paused;
      media.dispatchEvent(new Event("error"));
      if (first === "element") playing = !media.paused;
      const loads = lesson.starts.length;
      await sleep(20);
      Object.assign(media, { error: null });
      // A load of ours took the element over: Shaka's mending ends there.
      if (lesson.starts.length > loads) return;
      media.currentTime = 0;
      media.paused = true;
      media.dispatchEvent(new Event("emptied"));
      media.dispatchEvent(new Event("loadedmetadata"));
      media.currentTime = time;
      if (playing) await media.play();
      media.currentTime += 1;
      media.dispatchEvent(new Event("timeupdate"));
      await sleep(20);
    };
    return { ...lesson, cards, fails };
  }

  for (const first of ["element", "shaka"] as const) {
    it(`keeps its card while Shaka mends the stream, the ${first} hearing of it first`, async (t) => {
      const lesson = await lessonThatShakaMends(t, `sound-card-${first}`);
      const { controller, media } = lesson;
      await controller.play();
      await lesson.fails(40, first);
      assert.equal(media.paused, false);
      assert.deepEqual(lesson.cards, []);

      await lesson.fails(50, first);
      assert.deepEqual(lesson.starts, [40]);
      assert.deepEqual(lesson.cards, ["SOUND_OUTPUT_FAILED"]);
      assert.equal(controller.getSnapshot().media.lifecycle, "error");
      assert.equal(media.paused, true, "it plays on behind the card");
      assert.equal(
        controller.getSnapshot().media.playing,
        false,
        "the page thinks that it plays",
      );

      // The card's button.
      await controller.reload();
      assert.equal(lesson.error(), null);
      assert.equal(lesson.starts.length, 2);
      assert.equal(media.paused, false, "Try again does not play");
    });
  }

  it("keeps its card when the load that meets it ends well all the same", async (t) => {
    const lesson = await lessonThatShakaMends(t, "sound-card-load");
    const { controller, media } = lesson;
    await controller.play();
    lesson.shaka.hooks.load = () => {
      media.paused = true;
      Object.assign(media, { error: { code: 3, message: WORDS } });
      media.dispatchEvent(new Event("error"));
      Object.assign(media, { error: null });
    };
    await lesson.soundFails(40);
    assert.deepEqual(lesson.starts, [40]);
    assert.deepEqual(lesson.cards, ["SOUND_OUTPUT_FAILED"]);
    assert.equal(media.paused, true);
  });

  it("is one failure when the video element has its error only after the first report", async (t) => {
    const lesson = await lessonThatShakaMends(t, "sound-late-element");
    const { media } = lesson;
    media.currentTime = 40;
    const told = lesson.shakaReports();
    Object.assign(media, { error: { code: 3, message: WORDS } });
    media.dispatchEvent(new Event("error"));
    Object.assign(media, { error: null });
    await told;
    assert.deepEqual(lesson.starts, [40]);
    assert.deepEqual(lesson.cards, []);
  });

  it("is one failure however late Shaka tells of it", async (t) => {
    const lesson = await lessonThatShakaMends(t, "sound-late-shaka");
    let finish = () => {};
    lesson.shaka.hooks.load = () =>
      new Promise<void>((resolve) => (finish = resolve));
    await lesson.soundFails(40);
    await sleep(2_600); // Past the window a second report counts as the same.
    await lesson.shakaReports();
    finish();
    await sleep(20);
    assert.deepEqual(lesson.cards, []);
    lesson.shaka.hooks.load = undefined;
    await lesson.shakaReports();
    assert.deepEqual(lesson.cards, []);
    assert.equal(lesson.error(), null);
  });

  it("of the lesson being left is not the next one's", async (t) => {
    const lesson = await lessonThatShakaMends(t, "sound-left");
    const next = lesson.controller.load({
      source: { id: "sound-next", src: "https://x.test/sound-next.mpd" },
    });
    await lesson.soundFails(40);
    await next;
    assert.deepEqual(lesson.cards, []);
    assert.equal(lesson.error(), null);
  });

  it("leaves a real decode error to the ladder: AV1 goes to H.264", async (t) => {
    const lesson = await lessonWithSound(t, "sound-4");
    await lesson.failAt(40);
    assert.ok(lesson.saved.get("veolms.av1FailedLessons"));
  });
});
