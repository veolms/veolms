/// <reference types="node" />
/**
 * The limit Auto was lowered to on a computer that cannot keep up, kept for
 * the browser session: the next lesson and a reloaded page start at it.
 */
import assert from "node:assert/strict";
import {
  afterEach,
  beforeEach,
  describe,
  it,
  type TestContext,
} from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import {
  AutoQualityPressureController,
  STEP_UP_CLEAN_TICKS,
} from "../autoQualityAdaptation";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
} from "./fakePlayback";

const page = globalThis as { sessionStorage?: unknown };
const AV1 = "av01.0.08M.08";
const H264 = "avc1.640029";

beforeEach(() => {
  const kept = new Map<string, string>();
  page.sessionStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
});
afterEach(() => {
  delete page.sessionStorage;
});

/** A page of its own, with an engine of its own: a reload is a second one. */
async function openPage(t: TestContext) {
  installFakeElementClasses();
  (globalThis.document as { visibilityState?: string }).visibilityState =
    "visible";
  const fake = createFakeShaka();
  const runtime = (await fake.runtimeLoader()()) as unknown as {
    util: Record<string, unknown>;
  };
  runtime.util.PlayerConfiguration = {
    createDefault: () => ({
      adaptationSetCriteriaFactory: () => ({ configure() {}, create() {} }),
    }),
  };
  const engine = new ShakaVideoEngine({ runtimeLoader: fake.runtimeLoader() });
  const controller = new PlayerController(engine);
  t.after(() => controller.destroy());
  const media = new FakeMedia();
  await controller.attachMedia(media.asVideo());
  const player = fake.players.at(-1)!;
  type Abr = { enabled?: boolean; restrictions?: { maxHeight?: number } };
  /** Auto's limit in the player now. */
  let limit: number | null = null;
  /** What it was as Shaka chose the lesson's first picture. */
  let startedAt: number | null = null;
  const picks: number[] = [];
  /** The qualities of the lesson being opened: in only with its manifest. */
  let coming: typeof fake.tracks = [];
  /** Shaka's own choice: the tallest under the limit, on a fast line. */
  const choose = () => {
    const under = fake.tracks.filter(
      ({ height }) => height <= (limit ?? height),
    );
    for (const item of fake.tracks) item.active = item === under.at(-1);
  };
  Object.assign(player, {
    resetConfiguration: () => {
      limit = null;
    },
    configure: ({ abr }: { abr?: Abr }) => {
      if (abr?.restrictions) {
        const max = abr.restrictions.maxHeight;
        limit = max && Number.isFinite(max) ? max : null;
      }
      if (abr?.enabled) choose();
      return true;
    },
    selectVariantTrack: (track: { height: number }) => {
      picks.push(track.height);
      for (const item of fake.tracks) item.active = item === track;
    },
    // lib/player.js: "streaming" is sent once the manifest is in, and the
    // first picture is chosen after it.
    load: async () => {
      media.readyState = 4;
      fake.tracks.splice(0, Infinity, ...coming);
      player.listeners.get("streaming")?.({});
      startedAt = limit;
      if (!picks.length) choose();
    },
  });
  let clock = Date.now() + 15_000;
  let frames = 0;
  const inside = engine as unknown as {
    requirePlayer(): object;
    tryAdaptFromDecoderFreeze(...args: unknown[]): boolean;
    shouldEmitPlaybackStrain(report: object): boolean;
    evaluateAutoPressureAndAdapt(...args: unknown[]): boolean;
  };
  return {
    engine,
    media,
    configs: fake.configs,
    picks,
    limit: () => limit,
    strain: () => inside.shouldEmitPlaybackStrain({}),
    /** The picture froze; true when a lower quality is the answer. */
    freeze: () =>
      inside.tryAdaptFromDecoderFreeze(
        inside.requirePlayer(),
        engine.getSnapshot().source,
        {},
        "PLAYHEAD_FROZEN",
      ),
    watchCleanly(seconds: number) {
      for (let second = 0; second < seconds; second += 1) {
        clock += 1_000;
        frames += 30;
        media.currentTime += 1;
        inside.evaluateAutoPressureAndAdapt(
          media,
          { totalVideoFrames: frames, droppedVideoFrames: 0 },
          true,
          0,
          clock,
        );
      }
    },
    /** Opens a lesson; Auto's limit as its first picture is chosen. */
    async open(
      id: string,
      options: {
        codec?: string;
        streaming?: Record<string, unknown>;
        /** Prepared ahead on a player of its own (a hovered lesson). */
        prepared?: boolean;
      } = {},
    ): Promise<number | null> {
      coming = [360, 720, 1080].map((height, index) => ({
        id: index + 1,
        height,
        bandwidth: height * 1_000,
        videoCodec: options.codec ?? AV1,
        active: height === 1080,
      }));
      picks.length = 0;
      const source = {
        id,
        src: `https://x.test/${id}.mpd`,
        streaming: options.streaming,
      };
      if (options.prepared) {
        fake.tracks.splice(0, Infinity, ...coming);
        fake.preload(source).load = async () => {
          media.readyState = 4;
        };
      }
      await controller.load({ source });
      return startedAt;
    },
  };
}

describe("the lowered limit of automatic quality in a browser session", () => {
  it("is there from the start of the next lesson, and after a reload", async (t) => {
    const first = await openPage(t);
    assert.equal(await first.open("lesson-1"), null);
    first.strain();
    assert.equal(first.limit(), 720);
    assert.equal(await first.open("lesson-2"), 720);

    const reloaded = await openPage(t);
    assert.equal(await reloaded.open("lesson-2"), 720);
  });

  it("goes on from there: the next strain lowers it further", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.strain();
    await lesson.open("lesson-2");
    lesson.strain();
    assert.equal(lesson.limit(), 360);
    assert.equal(await lesson.open("lesson-3"), 360);
  });

  it("goes up after two clean minutes, and what it went up to is kept", async (t) => {
    const first = await openPage(t);
    await first.open("lesson-1");
    first.strain();
    first.strain();
    assert.equal(first.limit(), 360);

    const second = await openPage(t);
    assert.equal(await second.open("lesson-2"), 360);
    second.watchCleanly(STEP_UP_CLEAN_TICKS + 5);
    assert.equal(second.limit(), 720);
    assert.equal(await second.open("lesson-3"), 720);
    second.watchCleanly(STEP_UP_CLEAN_TICKS + 5);
    assert.equal(second.limit(), null);
    assert.equal(await second.open("lesson-4"), null);
  });

  it("goes up over short lessons too: their clean seconds add up", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.strain();
    lesson.watchCleanly(70);
    assert.equal(await lesson.open("lesson-2"), 720);
    lesson.watchCleanly(70);
    assert.equal(lesson.limit(), null);
  });

  it("is not used for the other codec", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1", { codec: AV1 });
    lesson.strain();
    assert.equal(await lesson.open("lesson-2", { codec: H264 }), null);
    assert.equal(await lesson.open("lesson-3", { codec: AV1 }), 720);
  });

  it("does not reach the other codec by way of a start height", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1", { codec: AV1 });
    lesson.strain();
    await lesson.open("lesson-2", {
      codec: H264,
      streaming: { startVideoHeight: 1080 },
    });
    assert.deepEqual(lesson.picks, [1080]);
    lesson.media.dispatchEvent(new Event("playing"));
    assert.equal(lesson.limit(), null);
  });

  it("holds a lesson prepared ahead from its first frame on", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.strain();
    lesson.configs.length = 0;
    await lesson.open("lesson-2", { prepared: true });
    // Not before: a new setting drops what was prepared.
    const limits = () =>
      lesson.configs.flatMap(({ abr }) => {
        const { restrictions } = (abr ?? {}) as {
          restrictions?: { maxHeight?: number };
        };
        return restrictions?.maxHeight ?? [];
      });
    assert.deepEqual(limits(), []);
    lesson.media.dispatchEvent(new Event("playing"));
    assert.deepEqual(limits(), [720]);
  });

  it("is gone once AV1 was changed to H.264", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1", { codec: AV1 });
    lesson.strain();
    const inside = lesson.engine as unknown as {
      applySmoothH264Switch(...args: unknown[]): boolean;
      supportsSmoothCodecSwitch(): boolean;
    };
    inside.supportsSmoothCodecSwitch = () => true;
    const player = lesson.engine as unknown as { requirePlayer(): object };
    inside.applySmoothH264Switch(
      player.requirePlayer(),
      lesson.engine.getSnapshot().source,
      "test",
    );
    assert.equal(await lesson.open("lesson-2", { codec: AV1 }), null);
  });

  it("is gone once Auto was chosen again", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.strain();
    lesson.engine.enableAutoQuality();
    assert.equal(await lesson.open("lesson-2"), null);
  });

  it("is gone once the speed was lowered to 1.25x or less", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.engine.setPlaybackRate(2);
    lesson.strain();
    lesson.engine.setPlaybackRate(1.5);
    assert.equal(await lesson.open("lesson-2"), 720);
    lesson.engine.setPlaybackRate(1.25);
    assert.equal(await lesson.open("lesson-3"), null);
  });

  it("stays when a reloaded page only sets the learner's slow speed again", async (t) => {
    const first = await openPage(t);
    await first.open("lesson-1");
    first.engine.setPlaybackRate(0.75);
    first.strain();

    const reloaded = await openPage(t);
    reloaded.engine.setPlaybackRate(0.75);
    assert.equal(await reloaded.open("lesson-1"), 720);
  });

  it("outlasts a press for double speed", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.strain();
    lesson.engine.setPlaybackRate(2);
    lesson.engine.setPlaybackRate(1);
    assert.equal(lesson.limit(), 720);
    assert.equal(await lesson.open("lesson-2"), 720);
    // Slower than it was lowered at: less to do for the computer.
    lesson.engine.setPlaybackRate(0.75);
    assert.equal(await lesson.open("lesson-3"), null);
  });

  it("outlasts a press for double speed that lowers it further", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.strain();
    lesson.engine.setPlaybackRate(2);
    lesson.strain();
    assert.equal(lesson.limit(), 360);
    lesson.engine.setPlaybackRate(1);
    assert.equal(lesson.limit(), 360);
    assert.equal(await lesson.open("lesson-2"), 360);
  });

  it("stays when a player sets the learner's slow speed after its lesson has loaded", async (t) => {
    const first = await openPage(t);
    await first.open("lesson-1");
    first.engine.setPlaybackRate(0.75);
    first.strain();

    const small = await openPage(t);
    assert.equal(await small.open("lesson-1"), 720);
    small.engine.setPlaybackRate(0.75);
    assert.equal(small.limit(), 720);
    assert.equal(await small.open("lesson-2"), 720);
  });

  it("is gone at normal speed when it was lowered at double, a raise and a reload in between", async (t) => {
    const first = await openPage(t);
    await first.open("lesson-1");
    first.engine.setPlaybackRate(2);
    first.strain();
    first.strain();
    first.engine.setPlaybackRate(1.5);
    first.watchCleanly(STEP_UP_CLEAN_TICKS + 5);
    assert.equal(first.limit(), 720);

    const second = await openPage(t);
    second.engine.setPlaybackRate(1.5);
    assert.equal(await second.open("lesson-2"), 720);
    second.engine.setPlaybackRate(1);
    assert.equal(second.limit(), null);
    assert.equal(await second.open("lesson-3"), null);
  });

  it("goes with any speed lowered to 1.25x or less with the switch off, as before", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1", {
      streaming: { stepDownReachesScreen: false },
    });
    lesson.strain();
    lesson.engine.setPlaybackRate(2);
    lesson.engine.setPlaybackRate(1);
    assert.equal(lesson.limit(), null);
  });

  it("leaves a quality chosen for the lesson, and a height held from the device", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.strain();
    const chosen = { streaming: { preferredVideoHeight: 1080 } };
    assert.equal(await lesson.open("lesson-2", chosen), null);
    assert.deepEqual(lesson.picks, [1080]);
    const held = { streaming: { holdVideoHeight: 1080 } };
    assert.equal(await lesson.open("lesson-3", held), null);
    assert.deepEqual(lesson.picks, [1080]);
    // Straining there, the held picture is brought down to the limit.
    lesson.strain();
    assert.equal(lesson.limit(), 720);
  });

  it("leaves a height held from the device when only the speed goes up", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.strain();
    await lesson.open("lesson-2", { streaming: { holdVideoHeight: 1080 } });
    Object.assign(lesson.media, {
      videoHeight: 1080,
      buffered: { length: 1, start: () => 0, end: () => 60 },
    });
    Object.assign(
      (lesson.engine as unknown as { requirePlayer(): object }).requirePlayer(),
      { getStats: () => ({ estimatedBandwidth: 20_000_000 }) },
    );
    lesson.picks.length = 0;
    lesson.engine.setPlaybackRate(2);
    assert.deepEqual(lesson.picks, []);
    assert.equal(lesson.limit(), null);
  });

  for (const [strains, kept] of [
    [1, 720],
    [2, 360],
  ] as const) {
    it(`is what a height held from the device comes down to when it freezes (${kept}p)`, async (t) => {
      const lesson = await openPage(t);
      await lesson.open("lesson-1");
      for (let time = 0; time < strains; time += 1) lesson.strain();
      await lesson.open("lesson-2", { streaming: { holdVideoHeight: 1080 } });
      // False: the lesson would be loaded again, or go to H.264.
      assert.equal(lesson.freeze(), true);
      assert.equal(lesson.limit(), kept);
    });
  }

  it("is above a start height, which goes on below it", async (t) => {
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.strain();
    await lesson.open("lesson-2", { streaming: { startVideoHeight: 1080 } });
    assert.deepEqual(lesson.picks, [720]);
    await lesson.open("lesson-3", { streaming: { startVideoHeight: 360 } });
    assert.deepEqual(lesson.picks, [360]);
  });

  it("is not kept with the switch off, where nothing raises it again", async (t) => {
    const lesson = await openPage(t);
    const off = { streaming: { stepDownReachesScreen: false } };
    await lesson.open("lesson-1", off);
    lesson.strain();
    assert.equal(await lesson.open("lesson-2"), null);
    lesson.strain();
    assert.equal(await lesson.open("lesson-3", off), null);
  });

  it("does not break playback when the browser's storage throws, or holds nonsense", async (t) => {
    const blocked = () => {
      throw new Error("blocked");
    };
    page.sessionStorage = {
      getItem: blocked,
      setItem: blocked,
      removeItem: blocked,
    };
    const lesson = await openPage(t);
    await lesson.open("lesson-1");
    lesson.strain();
    assert.equal(lesson.limit(), 720);
    lesson.engine.enableAutoQuality();
    assert.equal(await lesson.open("lesson-2"), null);

    for (const text of ["{", "null", '{"codec":"av01","height":"x"}']) {
      page.sessionStorage = {
        getItem: () => text,
        setItem: () => {},
        removeItem: () => {},
      };
      assert.equal(await lesson.open(`lesson-${text}`), null);
    }
  });
});

describe("a kept limit in a lesson with other heights", () => {
  const restored = (limit: number, heights: number[]) => {
    const controller = new AutoQualityPressureController();
    controller.reset(0);
    controller.restoreCap(limit, heights);
    return controller.adaptationCapHeight;
  };

  it("is the tallest of them it allows, so that it can go up again", () => {
    assert.equal(restored(480, [360, 720, 1080]), 360);
    assert.equal(restored(240, [360, 720]), 360);
    assert.equal(restored(720, [360, 720, 1080]), 720);
  });

  it("is none where it allows them all", () => {
    assert.equal(restored(720, [360, 720]), null);
    assert.equal(restored(360, []), null);
  });
});
