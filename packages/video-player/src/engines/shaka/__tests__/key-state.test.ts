/// <reference types="node" />
/**
 * A protected lesson whose key is refused (the server said no) or failed
 * (no usable answer after every try): that is the lesson's error until it
 * is loaded again, and nothing is mended, skipped or blamed on the video
 * meanwhile. The key server and Shaka's way of asking it are stand-ins, as
 * in slow-key.test.ts: a refusal is not asked again, an answer that fails
 * is, and the failure is told with Shaka's error event. A load does not
 * wait for the key; a prepared lesson's load does.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import { playerErrorWords } from "../../../controls/ErrorOverlay";
import type { VideoSource } from "../../../core/types";
import { PlayerController } from "../../../react/PlayerController";
import { resetVideoCodecChoiceForTests } from "../codec-choice";
import {
  getEarlyShakaPreloadSession,
  setEarlyShakaPreloadSessionForTests,
} from "../shaka-early-preload";
import {
  createShakaNetworkingFilters,
  registerShakaNetworkingFilters,
  SHAKA_LICENSE_RETRY_DEFAULTS,
  type ShakaPlayerLike,
  type ShakaRuntimeLike,
} from "../shaka-internal";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia } from "./fakePlayback";

const SEGMENT = 1;
const LICENSE = 2;
const MEDIA = 3;
const DRM = 6;
const KEY_URL = "https://x.test/key";
const KEY_CARD = "This video can't be unlocked";

/** How one try is answered: after this long, or never (null). */
type Answer = { afterMs: number; status?: number } | null;

describe("a key that is refused or failed", () => {
  const lesson = (n: number) => ({
    source: { id: `lesson-${n}`, src: `https://x.test/${n}.mpd` },
  });
  const realWindowTimers = {
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
  };
  let close = async () => {};
  let tick = () => {};
  afterEach(async () => {
    mock.timers.reset();
    Object.assign(window, realWindowTimers);
    await close();
    setEarlyShakaPreloadSessionForTests(null);
    delete (globalThis as { localStorage?: unknown }).localStorage;
    resetVideoCodecChoiceForTests();
  });

  /** Lets `ms` pass, with everything that waits on promises in between. */
  async function pass(ms: number): Promise<void> {
    for (let gone = 0; gone < ms; gone += 100) {
      mock.timers.tick(100);
      tick();
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  /**
   * A protected lesson opened to play, its key answered as `answers` says.
   * `loadMs`: how long the load itself takes. `prepared`: made ready this
   * long before it is opened. `av1`: the device plays the lesson in AV1.
   */
  async function opened(
    answers: (attempt: number) => Answer,
    options: {
      loadMs?: number;
      prepared?: number;
      av1?: boolean;
      autoPlay?: boolean;
    } = {},
  ) {
    const shaka = createFakeShaka();
    const runtime = (await shaka.runtimeLoader()()) as unknown as {
      net: unknown;
      util: { Error: { Category: Record<string, number> } };
    };
    mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: 1_000_000,
    });
    Object.assign(window, {
      setInterval,
      clearInterval,
      setTimeout,
      clearTimeout,
    });
    runtime.net = { NetworkingEngine: { RequestType: { SEGMENT, LICENSE } } };
    Object.assign(runtime.util.Error.Category, { MEDIA, DRM });

    /** What the device keeps between visits. */
    const stored = new Map<string, string>();
    if (options.av1) {
      stored.set(
        "veolms.videoCodec",
        JSON.stringify({ choice: "av1", reason: "hardware", at: Date.now() }),
      );
      Object.assign(globalThis, {
        localStorage: {
          getItem: (key: string) => stored.get(key) ?? null,
          setItem: (key: string, value: string) => stored.set(key, value),
          removeItem: (key: string) => stored.delete(key),
        },
      });
      resetVideoCodecChoiceForTests();
      const codecs = ["av01.0.08M.08", "avc1.640028"];
      shaka.tracks.push(
        ...codecs.map((videoCodec, index) =>
          Object.assign(
            { id: index, height: 1080, active: index === 0 },
            { videoCodec },
          ),
        ),
      );
    }

    const media = new FakeMedia();
    /** How often the element was told to play. */
    let plays = 0;
    Object.assign(media, {
      paused: false,
      buffered: { length: 1, start: () => 0, end: () => 600 },
      play: async () => void (plays += 1),
    });
    type Player = Parameters<NonNullable<typeof shaka.hooks.load>>[0];
    /** When each try for the key left. */
    const requests: number[] = [];
    let loads = 0;
    let hasKey = false;
    let asking: { dead: boolean } | null = null;
    /** When the key was given up, and when the page was shown an error. */
    let failedAt = 0;
    let shownAt = 0;
    let current: Player | null = null;
    tick = () => {
      if (hasKey) media.currentTime += 0.1;
    };

    /** Asks for `player`'s key; settles when it has come or is given up. */
    const askForKey = (player: Player): Promise<void> => {
      const run = (asking = { dead: false });
      const retry = shaka.configs
        .map(
          (config) =>
            (config.drm as { retryParameters?: unknown })?.retryParameters,
        )
        .findLast(Boolean) as typeof SHAKA_LICENSE_RETRY_DEFAULTS;
      const request = {
        uris: [KEY_URL],
        method: "POST",
        headers: {},
        attempt: 0,
        retryParameters: { ...retry },
      };
      return new Promise<void>((resolve, reject) => {
        const failure = (inner: object) => {
          failedAt = Date.now();
          return { category: DRM, severity: 2, code: 6007, data: [inner] };
        };
        const attempt = async (n: number) => {
          if (run.dead) return;
          request.attempt = n;
          for (const filter of player.networking.requestFilters) {
            await filter(LICENSE, request);
          }
          if (run.dead) return;
          requests.push(Date.now());
          const answer = answers(requests.length - 1);
          const limit = request.retryParameters.connectionTimeout;
          const again = (inner: object) => {
            if (n + 1 >= retry.maxAttempts) return reject(failure(inner));
            setTimeout(
              () => void attempt(n + 1),
              retry.baseDelay * retry.backoffFactor ** n,
            );
          };
          if (!answer || answer.afterMs >= limit) {
            setTimeout(() => {
              if (!run.dead) again({ code: 1003, data: [KEY_URL] });
            }, limit);
            return;
          }
          setTimeout(() => {
            if (run.dead) return;
            const bad = { code: 1001, data: [KEY_URL, answer.status] };
            if (answer.status && answer.status >= 500) return again(bad);
            // Shaka does not ask again after a refusal.
            if (answer.status) return reject(failure(bad));
            for (const filter of player.networking.responseFilters) {
              void filter(LICENSE, {
                uri: KEY_URL,
                headers: {},
                data: new ArrayBuffer(0),
              });
            }
            hasKey = true;
            resolve();
          }, answer.afterMs);
        };
        void attempt(0);
      });
    };

    const source = lesson(1).source;
    let preparedKey: Promise<void> | null = null;
    let preparedPlayer: object | null = null;
    if (options.prepared !== undefined) {
      const player = shaka.preload(source);
      preparedPlayer = player;
      shaka.configs.push({
        drm: { retryParameters: { ...SHAKA_LICENSE_RETRY_DEFAULTS } },
      });
      registerShakaNetworkingFilters(
        player as unknown as ShakaPlayerLike,
        createShakaNetworkingFilters(
          source as VideoSource,
          runtime as unknown as ShakaRuntimeLike,
        ),
      );
      preparedKey = askForKey(player);
      preparedKey.catch(() => undefined);
      await pass(options.prepared);
    }

    shaka.hooks.load = async (player, asset) => {
      loads += 1;
      current = player;
      if (player === preparedPlayer && typeof asset !== "string") {
        await preparedKey;
      } else {
        // A load starts over: the tries of the one before are dropped.
        if (asking) asking.dead = true;
        hasKey = false;
        askForKey(player).catch((detail: object) =>
          player.listeners.get("error")?.({ detail }),
        );
        if (options.loadMs) {
          await new Promise((resolve) => setTimeout(resolve, options.loadMs));
        }
      }
      // What the video is, is read without the key; its picture is not.
      media.dispatchEvent(new Event("loadedmetadata"));
      setTimeout(() => {
        if (current === player && !hasKey) {
          media.dispatchEvent(new Event("waitingforkey"));
        }
      }, 200);
    };

    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    const errors: string[] = [];
    engine.on("error", ({ error }) => errors.push(error.code));
    engine.on("snapshotchange", ({ error }) => {
      if (error) shownAt ||= Date.now();
    });
    void controller.attachMedia(media.asVideo());
    const started = Date.now();
    void controller
      .load({ ...lesson(1), autoPlay: options.autoPlay })
      .catch(() => undefined);
    await pass(300);
    close = async () => {
      shaka.hooks.load = undefined;
      if (asking) asking.dead = true;
      await controller.destroy();
    };
    const test = {
      engine,
      controller,
      media,
      requests,
      /** Every failure told to the page, also those the player got over. */
      errors,
      stored,
      /** The browser has read what the video is: its load is over. */
      loaded: () => media.readyState === 4,
      loads: () => loads,
      playing: () => hasKey && media.currentTime > 0,
      /** What the error card's button does (`PlayerController.reload`). */
      tryAgain: () =>
        engine
          .load(source as VideoSource, { startTime: media.currentTime })
          .catch(() => undefined),
      /** The next lesson made ready on a player of its own: its key asked for. */
      async prepareNext() {
        const player = shaka.preload(lesson(2).source);
        registerShakaNetworkingFilters(
          player as unknown as ShakaPlayerLike,
          createShakaNetworkingFilters(
            lesson(2).source as VideoSource,
            runtime as unknown as ShakaRuntimeLike,
          ),
        );
        for (const filter of player.networking.requestFilters) {
          await filter(LICENSE, {
            uris: [KEY_URL],
            method: "POST",
            headers: {},
          });
        }
      },
      /** What the element says when it is told to play, and plays. */
      play() {
        for (const type of ["play", "loadedmetadata", "playing"]) {
          media.dispatchEvent(new Event(type));
        }
      },
      /** The picture stops where it is, waiting for a key. */
      freeze() {
        const stand = media.currentTime;
        tick = () => {
          media.currentTime = stand;
        };
        media.dispatchEvent(new Event("waitingforkey"));
      },
      plays: () => plays,
      /** The picture stands, whatever key there is. */
      hold() {
        tick = () => {};
      },
      /** The picture moves, whatever was refused. */
      go() {
        tick = () => {
          media.currentTime += 0.1;
          media.dispatchEvent(new Event("timeupdate"));
        };
      },
      /**
       * The next lesson, made ready out of sight, is opened; it is ready
       * `ms` later, and this lesson's player is the engine's until then.
       */
      async openPrepared(ms: number) {
        shaka.preload(lesson(2).source);
        const standby = new FakeMedia();
        let ready: (ok: boolean) => void = () => {};
        const session = getEarlyShakaPreloadSession() as unknown as Record<
          string,
          unknown
        >;
        engine.setStandbyMedia(standby.asVideo());
        await pass(100);
        session.standby = {
          media: standby,
          isReady: false,
          ready: new Promise<boolean>((resolve) => (ready = resolve)),
        };
        session.consumed = false;
        void controller.load(lesson(2)).catch(() => undefined);
        await pass(ms);
        ready(true);
        hasKey = true;
        await pass(3_000);
      },
      /** The browser could not decode the picture. */
      decodeError() {
        current?.listeners.get("error")?.({
          detail: {
            category: MEDIA,
            severity: 2,
            code: 3016,
            data: ["PIPELINE_ERROR_DECODE: video decode error"],
          },
        });
      },
      /**
       * The key's card is up and stays: through play, and for a minute in
       * which nothing is loaded or asked for again and no other failure is
       * told.
       */
      async keepsKeyCard(code = "SHAKA_6007") {
        const shown = () => {
          const { error, lifecycle } = engine.getSnapshot();
          assert.equal(error?.code, code, "the key's error is not shown");
          assert.equal(lifecycle, "error");
          assert.equal(playerErrorWords(error!).title, KEY_CARD);
        };
        shown();
        if (failedAt) {
          assert.ok(shownAt - Math.max(failedAt, started) <= 2_000, "late");
        }
        const asked = requests.length;
        const loaded = loads;
        test.play();
        shown();
        await pass(60_000);
        test.play();
        shown();
        assert.equal(loads, loaded, "the lesson was loaded again");
        assert.equal(requests.length, asked, "the key was asked for again");
        assert.deepEqual([...new Set(errors)], [code]);
        assert.equal(engine.getSnapshot().awaitingKey, false);
      },
    };
    return test;
  }

  const refused: Answer = { afterMs: 300, status: 403 };

  it("stays the error when it is refused after the load, whatever plays", async () => {
    const test = await opened(() => refused);
    await pass(700);
    await test.keepsKeyCard();
    assert.equal(test.requests.length, 1);
  });

  it("stays the error when it is refused during the load", async () => {
    const test = await opened(() => refused, { loadMs: 1_000 });
    await pass(500);
    // Refused, and the load not over yet.
    assert.equal(test.engine.getSnapshot().error?.code, "SHAKA_6007");
    assert.equal(test.loaded(), false);
    await pass(1_500);
    assert.equal(test.loaded(), true);
    await test.keepsKeyCard();
    assert.equal(test.requests.length, 1);
  });

  it("stays the error when it was refused before the lesson was opened", async () => {
    const test = await opened(() => refused, { prepared: 2_000 });
    await test.keepsKeyCard();
    assert.equal(test.requests.length, 1);
  });

  it("is the error from the end of the load when every try failed during it", async () => {
    // Not shown before: a load that fails with it is made once more.
    const test = await opened(() => ({ afterMs: 100, status: 502 }), {
      loadMs: 3_000,
    });
    await pass(3_000);
    await test.keepsKeyCard();
    assert.equal(test.requests.length, 3);
  });

  it("stays the error when it never came", async () => {
    const test = await opened(() => null);
    await pass(45_000);
    await test.keepsKeyCard();
    assert.equal(test.requests.length, 3);
  });

  it("is asked for again by Try again, and the lesson then plays", async () => {
    const test = await opened((attempt) =>
      attempt === 0 ? refused : { afterMs: 200 },
    );
    await pass(1_000);
    assert.equal(test.engine.getSnapshot().error?.code, "SHAKA_6007");
    void test.tryAgain();
    await pass(2_000);
    const { awaitingKey, error, lifecycle } = test.engine.getSnapshot();
    assert.deepEqual(
      { awaitingKey, error, lifecycle },
      {
        awaitingKey: false,
        error: null,
        lifecycle: "ready",
      },
    );
    assert.equal(test.requests.length, 2);
    assert.ok(test.playing(), "the lesson does not play");
  });

  it("is gone with the next lesson", async () => {
    const test = await opened((attempt) =>
      attempt === 0 ? refused : { afterMs: 200 },
    );
    await pass(1_000);
    void test.controller.load(lesson(2)).catch(() => undefined);
    await pass(2_000);
    assert.equal(test.engine.getSnapshot().error, null);
    assert.equal(test.engine.getSnapshot().lifecycle, "ready");
    assert.ok(test.playing(), "the lesson does not play");
  });

  it("is not held against the lesson that plays when a prepared lesson's is refused", async () => {
    const test = await opened(() => ({ afterMs: 200 }));
    await pass(2_000);
    // Refused: its player says so to nobody, the engine not having it yet.
    await test.prepareNext();
    await pass(60_000);
    const { awaitingKey, error, lifecycle } = test.engine.getSnapshot();
    assert.deepEqual(
      { awaitingKey, error, lifecycle },
      {
        awaitingKey: false,
        error: null,
        lifecycle: "ready",
      },
    );
    assert.deepEqual(test.errors, []);
    assert.equal(test.loads(), 1);
    assert.ok(test.playing());
  });

  for (const [what, answer, ms] of [
    ["refused", { afterMs: 3_000, status: 403 }, 3_000],
    ["given up", { afterMs: 500, status: 502 }, 4_000],
  ] as const) {
    it(`is not the next lesson's error when it is ${what} while that one is opened`, async () => {
      const test = await opened(() => answer);
      await test.openPrepared(ms);
      const { error, lifecycle, source } = test.engine.getSnapshot();
      assert.deepEqual(
        { error, lifecycle, source: source?.id },
        { error: null, lifecycle: "ready", source: "lesson-2" },
      );
      // Nor told as a failure, which would count as the next lesson's.
      assert.deepEqual(test.errors, []);
    });
  }

  it("leaves the element told to play when it is refused during the load, so Try again plays", async () => {
    const test = await opened(() => refused, { loadMs: 1_000, autoPlay: true });
    await pass(2_000);
    assert.equal(test.engine.getSnapshot().error?.code, "SHAKA_6007");
    assert.equal(test.plays(), 1, "the element was not told to play");
    assert.equal(test.loads(), 1);
    assert.equal(test.requests.length, 1);
  });

  describe("under a picture that moves after all", () => {
    it("gives way, the key having come late", async () => {
      const test = await opened(() => refused);
      await pass(700);
      assert.equal(test.engine.getSnapshot().error?.code, "SHAKA_6007");
      test.go();
      await pass(300);
      const { error, lifecycle } = test.engine.getSnapshot();
      assert.deepEqual(
        { error, lifecycle },
        { error: null, lifecycle: "ready" },
      );
    });

    it("is back within a second when the picture stops for the key that never came", async () => {
      const test = await opened(() => refused);
      await pass(700);
      // The opening needs no key.
      test.go();
      await pass(2_000);
      assert.equal(test.engine.getSnapshot().error, null);
      test.freeze();
      await pass(1_000);
      await test.keepsKeyCard();
      assert.equal(test.requests.length, 1);
    });
  });

  it("is back when the browser said it waits for the key before the picture stopped", async () => {
    const test = await opened(() => refused, { av1: true });
    await pass(700);
    test.go();
    await pass(3_000);
    // Decoded ahead: the last pictures of the opening still run.
    test.media.dispatchEvent(new Event("waitingforkey"));
    await pass(300);
    test.hold();
    await pass(2_000);
    await test.keepsKeyCard();
    // Told once for the refusal and once for the stop, not at every look.
    assert.equal(test.errors.length, 2);
    assert.equal(test.requests.length, 1);
    assert.equal(test.stored.get("veolms.av1FailedLessons"), undefined);
  });

  it("is not shown on the next lesson while that one is made ready", async () => {
    const test = await opened(() => refused);
    await pass(700);
    test.go();
    await pass(2_000);
    test.hold();
    assert.equal(test.engine.getSnapshot().error, null);
    const opening = test.openPrepared(3_000);
    for (let i = 0; i < 5; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(test.engine.getSnapshot().lifecycle, "loading");
    test.media.dispatchEvent(new Event("waitingforkey"));
    assert.equal(test.engine.getSnapshot().error, null);
    await opening;
    assert.equal(test.engine.getSnapshot().error, null);
    assert.equal(test.engine.getSnapshot().lifecycle, "ready");
  });

  it("is not blamed when it came and the picture never starts", async () => {
    const test = await opened(() => ({ afterMs: 3_000 }), { av1: true });
    test.hold();
    await pass(60_000);
    assert.ok(!test.errors.includes("WAITING_FOR_KEY"), "blamed on the key");
    // The usual repair: the lesson is tried in H.264.
    assert.ok(test.stored.get("veolms.av1FailedLessons"));
  });

  describe("when the key does come", () => {
    it("starts as usual after a slow key, with nothing left of the wait", async () => {
      const test = await opened(() => ({ afterMs: 12_000 }));
      await pass(14_000);
      test.play();
      const { awaitingKey, error, lifecycle } = test.engine.getSnapshot();
      assert.deepEqual(
        { awaitingKey, error, lifecycle },
        {
          awaitingKey: false,
          error: null,
          lifecycle: "ready",
        },
      );
      assert.equal(test.requests.length, 1);
      assert.equal(test.loads(), 1);
      assert.deepEqual(test.errors, []);
      assert.ok(test.playing(), "the lesson does not play");
    });

    for (const afterMs of [200, 12_000]) {
      it(`still mends a decode error, the key having taken ${afterMs / 1000} s`, async () => {
        const test = await opened(() => ({ afterMs }));
        await pass(afterMs + 2_000);
        test.decodeError();
        await pass(2_000);
        assert.equal(test.loads(), 2, "the lesson was not loaded again");
        assert.equal(test.engine.getSnapshot().error, null);
        // Told as a failure the player got over.
        assert.deepEqual(test.errors, ["SHAKA_3016"]);
      });
    }
  });

  describe("a picture that waits for a key nobody is fetching", () => {
    it("is loaded again without giving up AV1 for the lesson", async () => {
      const test = await opened(() => ({ afterMs: 200 }), { av1: true });
      await pass(2_000);
      test.freeze();
      await pass(10_000);
      assert.equal(test.loads(), 2);
      assert.equal(test.stored.get("veolms.av1FailedLessons"), undefined);
    });

    it("says the key is missing when that did not help, not that the video is broken", async () => {
      const test = await opened(() => ({ afterMs: 200 }));
      await pass(2_000);
      test.freeze();
      await pass(10_000);
      assert.equal(test.loads(), 2);
      test.freeze();
      await pass(10_000);
      // Not skipped past, not loaded a third time.
      assert.equal(test.loads(), 2);
      await test.keepsKeyCard("WAITING_FOR_KEY");
    });
  });
});
