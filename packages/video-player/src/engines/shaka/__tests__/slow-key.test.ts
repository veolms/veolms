/// <reference types="node" />
/**
 * A protected lesson whose key is answered slowly. The key server and
 * Shaka's way of asking it are stand-ins here: each try is cut at the limit
 * the engine configured, tried again after the configured pause, and given
 * up after the configured number of tries (Shaka 5.2.7, NetworkingEngine).
 * A player that loads a lesson again asks for its key again.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import { SHAKA_LICENSE_RETRY_DEFAULTS } from "../shaka-internal";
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

  /** A protected lesson opened to play, its key answered as `answers` says. */
  async function opened(answers: (attempt: number) => Answer) {
    const shaka = createFakeShaka();
    const runtime = (await shaka.runtimeLoader()()) as unknown as {
      net: unknown;
      util: { Error: { Category: Record<string, number> } };
    };
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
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
    /** When each try for the key left. */
    const requests: number[] = [];
    let hasKey = false;
    let asking: { dead: boolean } | null = null;
    tick = () => {
      if (hasKey) media.currentTime += 0.1;
    };

    shaka.hooks.load = (player) => {
      // A load starts over: the tries of the one before are dropped.
      if (asking) asking.dead = true;
      const run = (asking = { dead: false });
      hasKey = false;
      const retry = shaka.configs
        .map(
          (config) =>
            (config.drm as { retryParameters?: unknown })?.retryParameters,
        )
        .findLast(Boolean) as typeof SHAKA_LICENSE_RETRY_DEFAULTS;
      const emit = (type: string, event: object) =>
        player.listeners.get(type)?.(event);
      const fail = (inner: object) =>
        emit("error", {
          detail: { category: DRM, severity: 2, code: 6007, data: [inner] },
        });
      // The browser has the first picture's data and no key for it.
      setTimeout(() => {
        if (!run.dead && !hasKey)
          media.dispatchEvent(new Event("waitingforkey"));
      }, 200);
      const request = { uris: [KEY_URL], method: "POST", headers: {} };
      for (const filter of player.networking.requestFilters) {
        void filter(LICENSE, request);
      }
      const attempt = (n: number) => {
        if (run.dead) return;
        requests.push(Date.now());
        const answer = answers(requests.length - 1);
        if (answer && answer.afterMs < retry.connectionTimeout) {
          setTimeout(() => {
            if (run.dead) return;
            if (answer.status) {
              // Shaka does not ask again after a refusal.
              fail({ code: 1001, data: [KEY_URL, answer.status] });
              return;
            }
            for (const filter of player.networking.responseFilters) {
              void filter(LICENSE, {
                uri: KEY_URL,
                headers: {},
                data: new ArrayBuffer(0),
              });
            }
            hasKey = true;
          }, answer.afterMs);
          return;
        }
        setTimeout(() => {
          if (run.dead) return;
          if (n + 1 >= retry.maxAttempts) {
            fail({ code: 1003, data: [KEY_URL] });
            return;
          }
          setTimeout(
            () => attempt(n + 1),
            retry.baseDelay * retry.backoffFactor ** n,
          );
        }, retry.connectionTimeout);
      };
      attempt(0);
    };

    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    const errors: string[] = [];
    engine.on("error", ({ error }) => errors.push(error.code));
    void controller.attachMedia(media.asVideo());
    const started = Date.now();
    const loaded = controller.load(lesson(1));
    await pass(300);
    await loaded;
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
      started,
      loads: () => shaka.log.filter((line) => line.startsWith("load ")).length,
      playing: () => hasKey && media.currentTime > 0,
    };
  }

  it("gives one try at least 20 s, and tries no more often than before", () => {
    assert.ok(SHAKA_LICENSE_RETRY_DEFAULTS.connectionTimeout >= 20_000);
    assert.ok(SHAKA_LICENSE_RETRY_DEFAULTS.maxAttempts <= 3);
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
      attempt === 0 ? null : { afterMs: 15_000 },
    );
    const limit = SHAKA_LICENSE_RETRY_DEFAULTS.connectionTimeout;
    await pass(limit + 15_000 + 3_000);
    assert.equal(test.requests.length, 2);
    assert.equal(test.loads(), 1, "the lesson was loaded again");
    assert.deepEqual(test.errors, []);
    assert.ok(test.playing(), "the lesson does not play");
  });

  it("says so when the key never comes, without asking more often", async () => {
    const test = await opened(() => null);
    const { connectionTimeout, maxAttempts } = SHAKA_LICENSE_RETRY_DEFAULTS;
    await pass(maxAttempts * connectionTimeout + 3_000);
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
    const seen: boolean[] = [];
    test.engine.on("snapshotchange", (snapshot) =>
      seen.push(snapshot.awaitingKey),
    );
    await pass(10_000);
    assert.equal(test.requests.length, 1);
    assert.ok(test.playing());
    assert.ok(!seen.includes(true));
  });

  it("still mends a picture that waits for a key nobody is fetching", async () => {
    const test = await opened(() => ({ afterMs: 200 }));
    await pass(2_000);
    // Played, then stopped for a key: none is asked for.
    const stand = test.media.currentTime;
    tick = () => {
      test.media.currentTime = stand;
    };
    test.media.dispatchEvent(new Event("waitingforkey"));
    await pass(10_000);
    assert.equal(test.loads(), 2);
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
