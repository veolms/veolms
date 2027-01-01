/// <reference types="node" />
/**
 * The decode-error ladder on a computer, where a test out of sight may run
 * before the lesson goes back up to its full quality.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it, type TestContext } from "node:test";

import { rememberedLowerHeight, rememberLowerHeight } from "../decodeLadder";
import { type createFakeShaka, sleep } from "./fakePlayback";
import { lessonOnComputer, locked } from "./lessonOnComputer";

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
