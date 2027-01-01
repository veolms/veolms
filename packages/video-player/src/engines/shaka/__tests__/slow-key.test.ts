/// <reference types="node" />
/**
 * A protected lesson whose key is answered slowly. The key server and
 * Shaka's way of asking it are stand-ins here (Shaka 5.2.7, NetworkingEngine):
 * a request has its own copy of the configured limits, every try goes
 * through the request filters first and is then cut at the limit the
 * request holds, tried again after the configured pause, and given up
 * after the configured number of tries. A player that loads a lesson again
 * asks for its key again; a prepared lesson's load waits for its key.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import type { VideoSource } from "../../../core/types";
import { getEarlyShakaPreloadSession } from "../shaka-early-preload";
import {
  createShakaNetworkingFilters,
  registerShakaNetworkingFilters,
  SHAKA_LICENSE_RETRY_DEFAULTS,
  shakaLicenceWait,
  type ShakaPlayerLike,
  type ShakaRuntimeLike,
} from "../shaka-internal";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia } from "./fakePlayback";

const SEGMENT = 1;
const LICENSE = 2;
const DRM = 6;
const KEY_URL = "https://x.test/key";

/** How one try is answered: after this long, or never (null). */
type Answer = { afterMs: number; status?: number } | null;

describe("a key that is answered slowly", () => {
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
   * `prepared`: made ready this long before it is opened, as a hovered or
   * next lesson is. `silent`: Shaka gives the key up without an error, as
   * it does for one of two keys. `startTime`: opened at this place, which
   * drops a lesson prepared for its beginning.
   */
  async function opened(
    answers: (attempt: number) => Answer,
    options: { prepared?: number; silent?: boolean; startTime?: number } = {},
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
    runtime.net = {
      NetworkingEngine: { RequestType: { SEGMENT, LICENSE } },
    };
    runtime.util.Error.Category.DRM = DRM;

    const media = new FakeMedia();
    Object.assign(media, {
      paused: false,
      buffered: { length: 1, start: () => 0, end: () => 600 },
    });
    type Player = Parameters<NonNullable<typeof shaka.hooks.load>>[0];
    /** When each try for the key left. */
    const requests: number[] = [];
    let loads = 0;
    let hasKey = false;
    let asking: { dead: boolean } | null = null;
    let current: Player | null = null;
    tick = () => {
      if (hasKey) media.currentTime += 0.1;
    };

    /** Asks for `player`'s key; settles when it has come or is given up. */
    const askForKey = (player: Player, counted = true): Promise<void> => {
      const run = counted ? (asking = { dead: false }) : { dead: false };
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
        const failure = (inner: object) => ({
          category: DRM,
          severity: 2,
          code: 6007,
          data: [inner],
        });
        const attempt = async (n: number) => {
          if (run.dead) return;
          request.attempt = n;
          for (const filter of player.networking.requestFilters) {
            await filter(LICENSE, request);
          }
          if (run.dead) return;
          if (counted) requests.push(Date.now());
          const answer = counted ? answers(requests.length - 1) : null;
          const limit = request.retryParameters.connectionTimeout;
          if (answer && answer.afterMs < limit) {
            setTimeout(() => {
              if (run.dead) return;
              if (answer.status) {
                // Shaka does not ask again after a refusal.
                reject(failure({ code: 1001, data: [KEY_URL, answer.status] }));
                return;
              }
              for (const filter of player.networking.responseFilters) {
                void filter(LICENSE, {
                  uri: KEY_URL,
                  headers: {},
                  data: new ArrayBuffer(0),
                });
              }
              if (counted) hasKey = true;
              resolve();
            }, answer.afterMs);
            return;
          }
          setTimeout(() => {
            if (run.dead) return;
            if (n + 1 >= retry.maxAttempts) {
              if (!options.silent) {
                reject(failure({ code: 1003, data: [KEY_URL] }));
              }
              return;
            }
            setTimeout(
              () => void attempt(n + 1),
              retry.baseDelay * retry.backoffFactor ** n,
            );
          }, limit);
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
      // One the stand-in player can write into its log.
      Object.assign(getEarlyShakaPreloadSession() ?? {}, {
        preloadPromise: Promise.resolve({
          destroy: async () => undefined,
          toString: () => "prepared",
        }),
      });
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

    shaka.hooks.load = (player, asset) => {
      loads += 1;
      current = player;
      // The browser has the first picture's data and no key for it.
      const waitsForKey = () =>
        setTimeout(() => {
          if (current === player && !hasKey) {
            media.dispatchEvent(new Event("waitingforkey"));
          }
        }, 200);
      if (player === preparedPlayer && typeof asset !== "string") {
        // The prepared lesson's own request goes on; its load waits for it.
        return preparedKey?.then(waitsForKey).then(() => undefined);
      }
      // A load starts over: the tries of the one before are dropped.
      if (asking) asking.dead = true;
      hasKey = false;
      waitsForKey();
      askForKey(player).catch((detail: object) =>
        player.listeners.get("error")?.({ detail }),
      );
      return undefined;
    };

    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    const errors: string[] = [];
    engine.on("error", ({ error }) => errors.push(error.code));
    const retries: string[] = [];
    engine.on("streamingretry", ({ code }) => retries.push(code));
    /** `awaitingKey`, each time it changed. */
    const notices: boolean[] = [];
    engine.on("snapshotchange", ({ awaitingKey }) => {
      if ((notices.at(-1) ?? false) !== awaitingKey) notices.push(awaitingKey);
    });
    void controller.attachMedia(media.asVideo());
    const started = Date.now();
    const loaded = controller
      .load({
        ...lesson(1),
        options: { startTime: options.startTime },
      })
      .catch(() => undefined);
    await pass(300);
    close = async () => {
      shaka.hooks.load = undefined;
      if (asking) asking.dead = true;
      await controller.destroy();
    };
    return {
      engine,
      controller,
      media,
      requests,
      /** Every failure told to the page, also those the player got over. */
      errors,
      /** Every load started over, by the failure it was started over for. */
      retries,
      notices,
      started,
      loaded,
      loads: () => loads,
      playing: () => hasKey && media.currentTime > 0,
      /** The picture stops where it is. */
      freeze() {
        const stand = media.currentTime;
        tick = () => {
          media.currentTime = stand;
        };
      },
      /** A further key is asked for (a second key, a renewal); no answer. */
      askAgain() {
        if (current) askForKey(current, false).catch(() => undefined);
      },
    };
  }

  const { connectionTimeout: FIRST_TRY, maxAttempts } =
    SHAKA_LICENSE_RETRY_DEFAULTS;
  /** What a later try has: see the filter tests below. */
  const LATER_TRY = 8_000;
  /** When a key that never comes is given up (the pauses are 0.5 and 0.75 s). */
  const GIVEN_UP = FIRST_TRY + 500 + LATER_TRY + 750 + LATER_TRY;

  it("gives the first try at least 20 s, and tries no more often than before", () => {
    assert.ok(FIRST_TRY >= 20_000);
    assert.ok(maxAttempts <= 3);
  });

  describe("the request filter, which Shaka runs before every try", () => {
    const runtime = {
      net: { NetworkingEngine: { RequestType: { SEGMENT, LICENSE } } },
    } as unknown as ShakaRuntimeLike;
    const request = (attempt: number) => ({
      uris: [KEY_URL],
      method: "POST",
      headers: {},
      attempt,
      retryParameters: { ...SHAKA_LICENSE_RETRY_DEFAULTS },
    });
    const limitAfter = async (
      source: object,
      type: number,
      attempt: number,
    ) => {
      const filters = createShakaNetworkingFilters(
        source as VideoSource,
        runtime,
      );
      const asked = request(attempt);
      await filters.requestFilter?.(type, asked);
      return asked.retryParameters.connectionTimeout;
    };

    it("leaves the first try its long limit and gives a later one 8 s", async () => {
      const source = lesson(1).source;
      assert.equal(await limitAfter(source, LICENSE, 0), FIRST_TRY);
      assert.equal(await limitAfter(source, LICENSE, 1), LATER_TRY);
      assert.equal(await limitAfter(source, LICENSE, 2), LATER_TRY);
      assert.equal(await limitAfter(source, SEGMENT, 1), FIRST_TRY);
    });

    it("leaves a page's own limits alone", async () => {
      const source = {
        ...lesson(1).source,
        networking: { licenseRetry: { connectionTimeoutMs: 30_000 } },
      };
      assert.equal(await limitAfter(source, LICENSE, 1), FIRST_TRY);
    });

    it("notes every try, until the first key has come", async () => {
      mock.timers.enable({ apis: ["Date"], now: 1_000 });
      const player = {
        getNetworkingEngine: () => ({
          registerRequestFilter() {},
          registerResponseFilter() {},
        }),
        addEventListener() {},
        removeEventListener() {},
      } as unknown as ShakaPlayerLike;
      const filters = createShakaNetworkingFilters(
        lesson(1).source as VideoSource,
        runtime,
      );
      registerShakaNetworkingFilters(player, filters);
      const wait = shakaLicenceWait(player);
      await filters.requestFilter?.(LICENSE, request(0));
      assert.equal(wait.askedAt, 1_000);
      mock.timers.tick(24_500);
      await filters.requestFilter?.(LICENSE, request(1));
      assert.equal(wait.askedAt, 25_500);
      await filters.responseFilter?.(LICENSE, {
        uri: KEY_URL,
        data: new ArrayBuffer(0),
      });
      assert.equal(wait.askedAt, 0);
      // A second key or a renewal is not the wait for the lesson's key.
      await filters.requestFilter?.(LICENSE, request(0));
      assert.equal(wait.askedAt, 0);
    });
  });

  for (const seconds of [12, 20]) {
    it(`plays when the key comes after ${seconds} s, having asked once`, async () => {
      const test = await opened(() => ({ afterMs: seconds * 1_000 }));
      await pass(seconds * 1_000 + 2_000);
      assert.equal(test.requests.length, 1, "the key was asked for again");
      assert.equal(test.loads(), 1, "the lesson was loaded again");
      assert.deepEqual(test.errors, []);
      assert.ok(test.playing(), "the lesson does not play");
      // Playing on: the wait is not held against the lesson afterwards.
      await pass(30_000);
      assert.equal(test.loads(), 1);
      assert.deepEqual(test.errors, []);
    });
  }

  it("plays on the second try when the first got no answer", async () => {
    const test = await opened((attempt) =>
      attempt === 0 ? null : { afterMs: 5_000 },
    );
    await pass(FIRST_TRY + 500 + 5_000 + 2_000);
    assert.equal(test.requests.length, 2);
    assert.equal(test.loads(), 1, "the lesson was loaded again");
    assert.deepEqual(test.errors, []);
    assert.ok(test.playing(), "the lesson does not play");
  });

  it("says so when the key never comes, without asking more often", async () => {
    const test = await opened(() => null);
    await pass(GIVEN_UP + 1_000);
    assert.equal(test.requests.length, maxAttempts);
    assert.equal(test.loads(), 1, "the lesson was loaded again");
    assert.equal(test.engine.getSnapshot().error?.code, "SHAKA_6007");
    // Nothing goes on behind the error.
    await pass(60_000);
    assert.equal(test.requests.length, maxAttempts);
  });

  it("shows a refused key at once", async () => {
    const test = await opened(() => ({ afterMs: 300, status: 403 }));
    await pass(500);
    assert.equal(test.engine.getSnapshot().error?.code, "SHAKA_6007");
    assert.ok(Date.now() - test.started <= 1_000);
    await pass(30_000);
    assert.equal(test.requests.length, 1);
  });

  it("tells the page only after a moment that the key is awaited", async () => {
    const test = await opened(() => ({ afterMs: 12_000 }));
    assert.equal(test.engine.getSnapshot().awaitingKey, false);
    await pass(4_000);
    assert.equal(test.engine.getSnapshot().awaitingKey, true);
    await pass(9_000);
    assert.equal(test.engine.getSnapshot().awaitingKey, false);
  });

  it("says nothing about a key that comes quickly", async () => {
    const test = await opened(() => ({ afterMs: 200 }));
    await pass(10_000);
    assert.equal(test.requests.length, 1);
    assert.ok(test.playing());
    assert.ok(!test.notices.includes(true));
  });

  it("still mends a picture that waits for a key nobody is fetching", async () => {
    const test = await opened(() => ({ afterMs: 200 }));
    await pass(2_000);
    test.freeze();
    test.media.dispatchEvent(new Event("waitingforkey"));
    await pass(10_000);
    assert.equal(test.loads(), 2);
  });

  it("mends a freeze while a further key is asked for, and says nothing", async () => {
    const test = await opened(() => ({ afterMs: 200 }));
    await pass(5_000);
    test.askAgain();
    test.freeze();
    await pass(12_000);
    assert.equal(test.loads(), 2, "the freeze was left alone");
    assert.ok(!test.notices.includes(true));
  });

  it("stops waiting for a key that is given up without a word", async () => {
    const test = await opened(() => null, { silent: true });
    await pass(GIVEN_UP);
    assert.equal(test.loads(), 1);
    assert.equal(test.engine.getSnapshot().awaitingKey, true);
    await pass(60_000);
    assert.deepEqual(test.notices.slice(0, 2), [true, false]);
    assert.ok(test.loads() > 1, "the picture was left standing");
  });

  describe("in a lesson made ready before it is opened", () => {
    it("plays when the key comes after 20 s, the load waiting for it", async () => {
      const test = await opened(() => ({ afterMs: 20_000 }), { prepared: 0 });
      assert.equal(test.engine.getSnapshot().lifecycle, "loading");
      await pass(4_000);
      assert.equal(test.engine.getSnapshot().awaitingKey, true);
      await pass(18_000);
      assert.equal(test.engine.getSnapshot().awaitingKey, false);
      assert.equal(test.requests.length, 1);
      assert.equal(test.loads(), 1);
      assert.deepEqual(test.retries, []);
      assert.deepEqual(test.errors, []);
      assert.ok(test.playing(), "the lesson does not play");
    });

    it("gives the key up before the load's own 45 s are over", async () => {
      const test = await opened(() => null, { prepared: 0 });
      assert.ok(GIVEN_UP < 45_000);
      await pass(GIVEN_UP + 500);
      assert.equal(test.requests.length, maxAttempts);
      // The load is made once more, as after any failure of the line...
      assert.deepEqual(test.retries, ["SHAKA_6007"]);
      await pass(GIVEN_UP + 3_000);
      // ...and that one's tries are the last: never the load's own limit.
      assert.deepEqual(test.retries, ["SHAKA_6007"]);
      assert.equal(test.requests.length, 2 * maxAttempts);
      assert.equal(test.engine.getSnapshot().error?.code, "SHAKA_6007");
    });

    it("knows of the key asked for before it was opened", async () => {
      const test = await opened(() => ({ afterMs: 12_000 }), {
        prepared: 2_500,
      });
      // Asked 2.8 s ago: the notice is due at 3 s, not 3 s from the opening.
      assert.deepEqual(test.notices, []);
      await pass(300);
      assert.deepEqual(test.notices, [true]);
      await pass(10_000);
      assert.deepEqual(test.notices, [true, false]);
      assert.equal(test.requests.length, 1);
      assert.equal(test.loads(), 1);
      assert.ok(test.playing(), "the lesson does not play");
    });

    it("says nothing when its key had come before it was opened", async () => {
      const test = await opened(() => ({ afterMs: 500 }), { prepared: 2_000 });
      await pass(10_000);
      assert.deepEqual(test.notices, []);
      assert.equal(test.requests.length, 1);
      assert.ok(test.playing());
    });

    it("waits for the new key when it is dropped for another place", async () => {
      const test = await opened(
        (attempt) => ({ afterMs: attempt === 0 ? 500 : 12_000 }),
        { prepared: 2_000, startTime: 100 },
      );
      await pass(14_000);
      assert.equal(test.loads(), 1);
      // The dropped one's and this one's.
      assert.equal(test.requests.length, 2);
      assert.deepEqual(test.notices, [true, false]);
      assert.ok(test.playing(), "the lesson does not play");
    });
  });

  const endings: Record<
    string,
    (test: Awaited<ReturnType<typeof opened>>) => Promise<unknown>
  > = {
    "another lesson": ({ controller }) => controller.load(lesson(2)),
    "a stop": ({ controller }) => controller.stop(),
    "a destroy": ({ controller }) => controller.destroy(),
  };
  for (const [name, end] of Object.entries(endings)) {
    it(`forgets the awaited key after ${name}`, async () => {
      // The next lesson's key comes at once.
      const test = await opened((attempt) =>
        attempt === 0 ? { afterMs: 20_000 } : { afterMs: 100 },
      );
      await pass(4_000);
      assert.equal(test.engine.getSnapshot().awaitingKey, true);
      const asked = test.requests.length;
      const ended = end(test);
      await pass(1_000);
      await ended;
      assert.equal(test.engine.getSnapshot().awaitingKey, false);
      await pass(30_000);
      assert.equal(test.engine.getSnapshot().awaitingKey, false);
      assert.equal(test.engine.getSnapshot().error, null);
      // Only the lesson opened next asks, once.
      assert.equal(
        test.requests.length,
        asked + (name === "another lesson" ? 1 : 0),
      );
    });
  }
});
