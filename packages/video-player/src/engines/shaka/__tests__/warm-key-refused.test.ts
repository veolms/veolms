/// <reference types="node" />
/**
 * A lesson made ready ahead asks for its key as a warm-up (`warm=1`), and
 * the key server may refuse that one: the lesson opened then asks as usual,
 * and the learner sees only a slower start. Shaka is a stand-in that does
 * with a key what 5.2.7 does (seen with the real one): a refused request
 * is made three times, the same request going through the filters again,
 * then waiting its pause, and cut at the limit it then holds; a
 * prepared lesson's load waits for its key and fails with it; one given up
 * before is destroyed, and loading it fails with 7006; the failure is told
 * on the player only once that player loads the lesson.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import { playerErrorWords } from "../../../controls/ErrorOverlay";
import type { VideoSource } from "../../../core/types";
import { PlayerController } from "../../../react/PlayerController";
import {
  setEarlyShakaPreloadSessionForTests,
  startEarlyShakaPreload,
} from "../shaka-early-preload";
import { SHAKA_LICENSE_RETRY_DEFAULTS } from "../shaka-internal";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

const LICENSE = 2;
const DRM = 6;
const KEY_URL = "https://x.test/key";
const WARM_URL = `${KEY_URL}?warm=1`;
const TRIES = SHAKA_LICENSE_RETRY_DEFAULTS.maxAttempts;
const REFUSED_MS = 300;
const SLOW_MS = 15_000;
/** What a real request's first try has, and a later one. */
const FIRST = SHAKA_LICENSE_RETRY_DEFAULTS.connectionTimeout;
const LATER = 8_000;

installFakeElementClasses();

const lesson = (n: number): VideoSource => ({
  id: `lesson-${n}`,
  src: `https://x.test/${n}.mpd`,
});

/** Where the prepared lesson is when it is opened. */
type Path = "attach" | "load" | "standby";

describe("a warm-up key that is refused", () => {
  const realWindowTimers = {
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
  };
  let close = async () => {};
  let running = false;
  /** Lets the time go by, much faster than it does. */
  async function runClock(): Promise<void> {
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
    running = true;
    while (running) {
      mock.timers.tick(10);
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  afterEach(async () => {
    await close();
    running = false;
    mock.timers.reset();
    Object.assign(window, realWindowTimers);
    setEarlyShakaPreloadSessionForTests(null);
  });

  /**
   * Lesson 2 made ready, its warm-up refused, and opened while try number
   * `openAt` is on its way, in the pause after the first ("pause"), or once
   * all have failed ("given up").
   * `realStatus`: how a real request is answered, after `realMs`.
   * `warmMs`: the warm-up is granted after this long, not refused.
   * `warmLost`: the warm-up gets no answer, and is cut.
   * `frameMs`: how long after the key the first picture is there.
   * `againMs`: the same lesson is opened again after this long.
   * `noLoad`: the element comes, and no lesson is opened.
   * `openThird`: lesson 3 is opened while lesson 2 is loaded once more, as
   * its new player is made or as that one loads.
   * `lateKey`: the key is asked for by the loaded video, not before, so the
   * prepared lesson is ready to show while its key is still on its way.
   */
  async function opened(
    path: Path,
    openAt: number | "pause" | "given up",
    options: {
      realStatus?: number;
      realMs?: number;
      warmMs?: number;
      warmLost?: boolean;
      lateKey?: boolean;
      noLoad?: boolean;
      openThird?: "rebuild" | "load";
      frameMs?: number;
      againMs?: number;
    } = {},
  ) {
    void runClock();
    const shaka = createFakeShaka();
    const runtime = (await shaka.runtimeLoader()()) as unknown as {
      net: unknown;
      util: { Error: { Category: Record<string, number> } };
    };
    runtime.net = { NetworkingEngine: { RequestType: { LICENSE } } };
    runtime.util.Error.Category.DRM = DRM;
    type Player = Parameters<NonNullable<typeof shaka.hooks.load>>[0];
    interface Manager {
      destroyed: boolean;
      target: Player | null;
      done: Promise<void>;
      destroy(): Promise<void>;
    }
    /** The key requests that left. */
    const asked: string[] = [];
    /** The limit each of them had. */
    const limits: number[] = [];
    let failures = 0;
    /** How often the element was told to play. */
    let plays = 0;
    /** Lesson 1 has its key; from then on `realStatus` counts. */
    let realStatus = 200;

    const askForKey = async (player: Player): Promise<void> => {
      const retry = { ...SHAKA_LICENSE_RETRY_DEFAULTS };
      const request = {
        uris: [KEY_URL],
        method: "POST",
        headers: {},
        attempt: 0,
        retryParameters: { ...retry } as { connectionTimeout: number },
      };
      let failure: object = {};
      for (let attempt = 0; attempt < TRIES; attempt += 1) {
        request.attempt = attempt;
        for (const filter of player.networking.requestFilters) {
          await filter(LICENSE, request);
        }
        if (attempt > 0) {
          await sleep(retry.baseDelay * retry.backoffFactor ** (attempt - 1));
        }
        const uri = request.uris[0]!;
        const limit = request.retryParameters.connectionTimeout;
        asked.push(uri);
        limits.push(limit);
        const warm = uri === WARM_URL;
        const answerMs = warm
          ? (options.warmMs ?? REFUSED_MS)
          : (options.realMs ?? 200);
        if (answerMs >= limit || (warm && options.warmLost)) {
          await sleep(limit);
          // Shaka reads the address when the try is cut.
          failure = { code: 1003, data: [request.uris[0], LICENSE] };
        } else {
          await sleep(answerMs);
          const status = warm && !options.warmMs ? 403 : realStatus;
          if (status === 200) {
            for (const filter of player.networking.responseFilters) {
              await filter(LICENSE, {
                uri,
                headers: {},
                data: new ArrayBuffer(0),
              });
            }
            return;
          }
          failure = { code: 1001, data: [uri, status, "", {}, LICENSE, uri] };
        }
        failures += 1;
      }
      throw { category: DRM, severity: 2, code: 6007, data: [failure] };
    };
    const tell = (player: Player | null, detail: unknown) =>
      player?.listeners.get("error")?.({ detail: detail as object });

    shaka.hooks.preload = (player): Manager => {
      const manager: Manager = {
        destroyed: false,
        target: null,
        done: Promise.resolve(),
        async destroy() {
          manager.destroyed = true;
        },
      };
      if (options.lateKey) return manager;
      manager.done = askForKey(player).catch((error) => {
        manager.destroyed = true;
        tell(manager.target, error);
        throw error;
      });
      manager.done.catch(() => undefined);
      return manager;
    };
    shaka.hooks.load = async (player, asset) => {
      if (typeof asset === "string") {
        askForKey(player).catch((error) => tell(player, error));
        await sleep(200);
        return;
      }
      const manager = asset as Manager;
      if (manager.destroyed) throw { category: 7, severity: 2, code: 7006 };
      manager.target = player;
      await manager.done;
      await sleep(options.frameMs ?? 0);
      if (options.lateKey) {
        askForKey(player).catch((error) => tell(player, error));
      }
    };

    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    close = () => controller.destroy();
    const errors: string[] = [];
    engine.on("error", ({ error }) => errors.push(error.code));
    /** Every error the page was given to show. */
    const shown: string[] = [];
    engine.on("snapshotchange", ({ error }) => {
      if (error) shown.push(error.code);
    });

    const standby = new FakeMedia();
    if (path !== "attach") {
      await controller.attachMedia(new FakeMedia().asVideo());
      if (path === "standby") engine.setStandbyMedia(standby.asVideo());
      await controller.load({ source: lesson(1) });
      await sleep(50);
      asked.length = 0;
      limits.length = 0;
    }
    realStatus = options.realStatus ?? 200;
    await startEarlyShakaPreload(lesson(2), {
      runtimeLoader: shaka.runtimeLoader(),
      speculative: true,
      warmLicence: true,
    });
    if (typeof openAt === "number") {
      while (asked.length < openAt) await sleep(10);
      await sleep(100);
    } else {
      while (failures < (openAt === "pause" ? 1 : TRIES)) await sleep(10);
    }
    if (path === "attach") {
      void controller.attachMedia(new FakeMedia().asVideo());
    }
    if (options.noLoad) {
      await sleep(10_000);
      return { engine, asked, limits, errors, shown, plays };
    }
    void controller.load({ source: lesson(2) }).catch(() => undefined);
    if (options.againMs) {
      await sleep(options.againMs);
      void controller.load({ source: lesson(2) }).catch(() => undefined);
    }
    if (options.openThird) {
      standby.paused = false;
      // Shown at once, with the time it is of: the engine compares the two.
      Object.assign(standby, {
        requestVideoFrameCallback: (shown: VideoFrameRequestCallback) =>
          setTimeout(() => {
            const mediaTime = standby.currentTime;
            shown(0, { mediaTime } as VideoFrameCallbackMetadata);
          }, 40),
      });
      standby.play = async () => void (plays += 1);
      const made = shaka.players.length;
      const reloads = () =>
        options.openThird === "rebuild"
          ? shaka.players.length > made
          : asked.at(-1) === KEY_URL;
      for (let i = 0; i < 1_000 && !reloads(); i += 1) await sleep(10);
      assert.ok(reloads(), "lesson 2 was not loaded again");
      void controller.load({ source: lesson(3) }).catch(() => undefined);
      await sleep(5_000);
    }
    await sleep(
      5_000 +
        2 * (options.realMs ?? options.warmMs ?? 0) +
        (options.warmLost ? 60_000 : 0),
    );
    return {
      engine,
      asked,
      limits,
      errors,
      shown,
      plays,
    };
  }

  /** When it is opened, and the warm-up's tries that left by then. */
  const moments = [
    ["given up before the lesson is opened", "given up", 3],
    ["refused while the lesson is opened", 1, 1],
    ["given up while the lesson is opened", 3, 3],
  ] as const;
  for (const path of ["attach", "load", "standby"] as const) {
    for (const [moment, openAt, warmTries] of moments) {
      const warmed = Array<string>(warmTries).fill(WARM_URL);
      it(`${path}: ${moment}, it only makes the start slower`, async () => {
        const test = await opened(path, openAt);
        const { error, lifecycle, source } = test.engine.getSnapshot();
        assert.deepEqual(
          { error, lifecycle, source: source?.id, shown: test.shown },
          { error: null, lifecycle: "ready", source: "lesson-2", shown: [] },
        );
        assert.deepEqual(test.errors, []);
        assert.deepEqual(test.asked, [...warmed, KEY_URL]);
      });

      it(`${path}: ${moment}, it leaves a refusal of the real request its card`, async () => {
        const test = await opened(path, openAt, { realStatus: 403 });
        const { error, lifecycle } = test.engine.getSnapshot();
        assert.equal(error?.code, "SHAKA_6007");
        assert.equal(lifecycle, "error");
        assert.equal(
          playerErrorWords(error!).title,
          "This video can't be unlocked",
        );
        // The refused request's other tries, or a load of its own; a standby
        // that gets no key is followed by one.
        const real =
          (openAt === 1 ? TRIES - 1 : 0) +
          (openAt === 1 && path !== "standby" ? 0 : TRIES);
        assert.deepEqual(test.asked, [
          ...warmed,
          ...Array<string>(real).fill(KEY_URL),
        ]);
      });
    }
  }

  it("standby: given up when the lesson is on screen, it loads it once more with a real request", async () => {
    const test = await opened("standby", 3, { lateKey: true });
    const { error, lifecycle } = test.engine.getSnapshot();
    assert.deepEqual(
      { error, lifecycle, shown: test.shown },
      { error: null, lifecycle: "ready", shown: [] },
    );
    assert.deepEqual(test.errors, []);
    assert.deepEqual(test.asked, [WARM_URL, WARM_URL, WARM_URL, KEY_URL]);
  });

  // A warm-up's failure says nothing of how long a real request takes.
  const openings = [
    [1, 1],
    ["pause", 2],
    [3, 3],
    ["given up", 3],
  ] as const;
  for (const path of ["attach", "load", "standby"] as const) {
    for (const [openAt, warmTries] of openings) {
      it(`${path}, opened at ${openAt}: a key that takes 15 s is asked for once, with the first try's limit`, async () => {
        const test = await opened(path, openAt, { realMs: SLOW_MS });
        assert.deepEqual(test.asked, [
          ...Array<string>(warmTries).fill(WARM_URL),
          KEY_URL,
        ]);
        assert.equal(test.limits.at(-1), FIRST);
        const { error, lifecycle } = test.engine.getSnapshot();
        assert.deepEqual(
          { error, lifecycle },
          { error: null, lifecycle: "ready" },
        );
        assert.deepEqual(test.shown, []);
      });
    }
  }

  for (const path of ["attach", "load", "standby"] as const) {
    for (const warmMs of [200, SLOW_MS]) {
      it(`${path}: granted after ${warmMs / 1000} s, it is the lesson's key`, async () => {
        const test = await opened(path, 1, { warmMs });
        assert.deepEqual(test.asked, [WARM_URL]);
        const { error, lifecycle } = test.engine.getSnapshot();
        assert.deepEqual(
          { error, lifecycle },
          { error: null, lifecycle: "ready" },
        );
      });
    }
  }

  // Opened 0.1 s after the request, it looks every 6 s.
  for (const warmMs of [6_000, 12_000]) {
    it(`standby: granted after ${warmMs / 1000} s, just before a look, its picture is waited for`, async () => {
      const test = await opened("standby", 1, { warmMs, frameMs: 500 });
      assert.deepEqual(test.asked, [WARM_URL]);
      assert.equal(test.engine.getSnapshot().lifecycle, "ready");
    });
  }

  it("standby: is waited for once more when its lesson is opened twice", async () => {
    const test = await opened("standby", 1, {
      warmMs: SLOW_MS,
      againMs: 2_000,
    });
    assert.deepEqual(test.asked, [WARM_URL]);
    assert.equal(test.engine.getSnapshot().lifecycle, "ready");
  });

  it("cuts a real request's own later tries as before", async () => {
    const test = await opened("attach", 1, { realStatus: 502 });
    assert.deepEqual(test.asked.slice(0, 3), [WARM_URL, KEY_URL, KEY_URL]);
    assert.deepEqual(test.limits.slice(1, 3), [FIRST, LATER]);
  });

  it("is not the lesson's error when its last try is cut with the lesson on screen", async () => {
    const test = await opened("standby", 3, { lateKey: true, warmLost: true });
    assert.deepEqual(test.shown, []);
    assert.equal(test.engine.getSnapshot().lifecycle, "ready");
    assert.equal(test.asked.at(-1), KEY_URL);
  });

  it("stays a warm-up while no lesson is opened, whoever holds its player", async () => {
    const test = await opened("attach", 1, { noLoad: true });
    assert.deepEqual(test.asked, [WARM_URL, WARM_URL, WARM_URL]);
    assert.deepEqual(test.shown, []);
  });

  for (const openThird of ["rebuild", "load"] as const) {
    it(`leaves a lesson opened during the reload alone (${openThird})`, async () => {
      const test = await opened("standby", 3, { lateKey: true, openThird });
      const { error, lifecycle, source } = test.engine.getSnapshot();
      assert.deepEqual(
        { error, lifecycle, source: source?.id },
        { error: null, lifecycle: "ready", source: "lesson-3" },
      );
      assert.equal(test.plays, 0, "started by the lesson before it");
    });
  }
});
