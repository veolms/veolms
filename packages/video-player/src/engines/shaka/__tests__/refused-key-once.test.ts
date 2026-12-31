/// <reference types="node" />
/**
 * A key the server refuses is asked for once: no later try changes the
 * answer. One that got no answer, or a server's own trouble, is tried again.
 * Shaka is a stand-in that does with a key what 5.2.7 does: up to three
 * tries, and after each failed one, a refusal too, it tells of it with a
 * "retry" event that can call the next try off; then the filters, the pause
 * and the request.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { afterEach, describe, it, mock } from "node:test";

import type { VideoSource } from "../../../core/types";
import { PlayerController } from "../../../react/PlayerController";
import {
  setEarlyShakaPreloadSessionForTests,
  startEarlyShakaPreload,
} from "../shaka-early-preload";
import {
  createShakaNetworkingFilters,
  registerShakaNetworkingFilters,
  SHAKA_LICENSE_RETRY_DEFAULTS,
  type ShakaPlayerLike,
  type ShakaRuntimeLike,
} from "../shaka-internal";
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
interface RealNetworking {
  request(type: number, request: object): { promise: Promise<unknown> };
  configure(config: object): void;
  destroy(): Promise<void>;
}
// Newer than Node's own Map; browsers get it from Shaka's polyfills.
Object.assign(Map.prototype, {
  getOrInsertComputed(
    this: Map<unknown, unknown>,
    key: unknown,
    make: (key: unknown) => unknown,
  ) {
    if (!this.has(key)) this.set(key, make(key));
    return this.get(key);
  },
});
const realShaka = createRequire(import.meta.url)("shaka-player") as {
  net: {
    NetworkingEngine: {
      new (): RealNetworking;
      registerScheme(scheme: string, plugin: (uri: string) => unknown): void;
      makeRequest(uris: string[], retry: object): object;
    };
  };
  util: {
    AbortableOperation: { failed(error: unknown): unknown };
    Error: new (...values: unknown[]) => Error;
  };
};
globals.window = page;

const LICENSE = 2;
const DRM = 6;
const KEY_URL = "https://x.test/key";
const WARM_URL = `${KEY_URL}?warm=1`;
const ANSWER_MS = 200;

installFakeElementClasses();

const lesson: VideoSource = { id: "lesson", src: "https://x.test/1.mpd" };

/** An HTTP status, a line that fails at once, or no answer at all. */
type Answer = number | "no line" | "lost";

describe("a key the server refuses", () => {
  const realWindowTimers = {
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
  };
  let close = async () => {};
  let running = false;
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
   * The lesson opened, its real key requests answered with `answers` in
   * turn (the last one again after that). `warm`: made ready ahead first,
   * with a warm-up that is refused, and opened as that is on its way, on an
   * element attached then ("attach"), one in use ("load") or a hidden one.
   */
  async function opened(
    answers: Answer[],
    warm?: "attach" | "load" | "standby",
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
    const asked: string[] = [];
    let real = 0;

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
      for (let attempt = 0; attempt < retry.maxAttempts; attempt += 1) {
        request.attempt = attempt;
        for (const filter of player.networking.requestFilters) {
          await filter(LICENSE, request);
        }
        if (attempt > 0) {
          await sleep(retry.baseDelay * retry.backoffFactor ** (attempt - 1));
        }
        const uri = request.uris[0]!;
        asked.push(uri);
        const answer =
          uri === WARM_URL ? 403 : (answers[real++] ?? answers.at(-1)!);
        if (answer === "lost") {
          await sleep(request.retryParameters.connectionTimeout);
          failure = { code: 1003, severity: 1, data: [uri, LICENSE] };
        } else {
          await sleep(ANSWER_MS);
          if (answer === 200) {
            for (const filter of player.networking.responseFilters) {
              const data = new ArrayBuffer(0);
              await filter(LICENSE, { uri, headers: {}, data });
            }
            return;
          }
          failure =
            answer === "no line"
              ? { code: 1002, severity: 1, data: [uri, null, LICENSE] }
              : {
                  code: 1001,
                  severity: 1,
                  data: [uri, answer, "", {}, LICENSE, uri],
                };
        }
        const told = new Event("retry", { cancelable: true });
        player.networking.dispatchEvent(
          Object.assign(told, { error: failure }),
        );
        if (told.defaultPrevented) break;
      }
      throw { category: DRM, severity: 2, code: 6007, data: [failure] };
    };

    shaka.hooks.preload = (player) => {
      const done = askForKey(player);
      done.catch(() => undefined);
      return { done, destroy: async () => undefined };
    };
    shaka.hooks.load = async (player, asset) => {
      if (typeof asset !== "string") {
        await (asset as { done: Promise<void> }).done;
        return;
      }
      askForKey(player).catch((detail: object) =>
        player.listeners.get("error")?.({ detail }),
      );
      await sleep(50);
    };

    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const controller = new PlayerController(engine);
    close = () => controller.destroy();
    let openedAt = 0;
    let cardMs: number | null = null;
    engine.on("snapshotchange", ({ error }) => {
      if (error) cardMs ??= Date.now() - openedAt;
    });
    if (warm !== "attach") {
      await controller.attachMedia(new FakeMedia().asVideo());
    }
    if (warm === "standby") engine.setStandbyMedia(new FakeMedia().asVideo());
    if (warm) {
      await startEarlyShakaPreload(lesson, {
        runtimeLoader: shaka.runtimeLoader(),
        speculative: true,
        warmLicence: true,
      });
      while (asked.length < 1) await sleep(10);
      await sleep(ANSWER_MS / 2);
    }
    openedAt = Date.now();
    if (warm === "attach") {
      void controller.attachMedia(new FakeMedia().asVideo());
    }
    void controller.load({ source: lesson }).catch(() => undefined);
    await sleep(60_000);
    const { error, lifecycle } = engine.getSnapshot();
    return {
      warmed: asked.filter((uri) => uri === WARM_URL).length,
      asked: asked.filter((uri) => uri === KEY_URL).length,
      cardMs: cardMs as number | null,
      code: error?.code ?? null,
      lifecycle,
    };
  }

  for (const status of [400, 401, 403, 404, 410]) {
    it(`is asked for once, and its card shows at once (${status})`, async () => {
      const test = await opened([status]);
      assert.equal(test.asked, 1);
      assert.equal(test.code, "SHAKA_6007");
      assert.ok(test.cardMs! < 500, `the card took ${test.cardMs} ms`);
    });
  }

  it("is not asked for again when it is refused after a lost answer", async () => {
    const test = await opened(["lost", 403]);
    assert.equal(test.asked, 2);
    assert.equal(test.code, "SHAKA_6007");
    assert.ok(test.cardMs! < 25_500, `the card took ${test.cardMs} ms`);
  });

  for (const passing of [
    408,
    425,
    429,
    500,
    503,
    202,
    "no line",
    "lost",
  ] as const) {
    it(`is not taken for one that failed on the way (${passing})`, async () => {
      const test = await opened([passing, passing, 200]);
      assert.equal(test.asked, 3);
      assert.deepEqual(
        { code: test.code, lifecycle: test.lifecycle, cardMs: test.cardMs },
        { code: null, lifecycle: "ready", cardMs: null },
      );
    });
  }

  for (const path of ["attach", "load", "standby"] as const) {
    it(`${path}: a refused warm-up is followed by one real request`, async () => {
      const test = await opened([200], path);
      assert.deepEqual([test.warmed, test.asked], [1, 1]);
      assert.deepEqual([test.code, test.lifecycle], [null, "ready"]);
    });
  }

  for (const path of ["attach", "load"] as const) {
    it(`${path}: a real request refused after a refused warm-up is the last`, async () => {
      const test = await opened([403], path);
      assert.deepEqual([test.warmed, test.asked], [1, 1]);
      assert.equal(test.code, "SHAKA_6007");
    });
  }

  it("standby: is asked for once more only by the load that takes its place", async () => {
    const test = await opened([403], "standby");
    assert.deepEqual([test.warmed, test.asked], [1, 2]);
    assert.equal(test.code, "SHAKA_6007");
  });

  for (const [status, tries] of [
    [403, 1],
    [503, 3],
  ] as const) {
    it(`is given up by the real Shaka too (${status}: ${tries})`, async (t) => {
      const { NetworkingEngine } = realShaka.net;
      let sent = 0;
      NetworkingEngine.registerScheme("keytest", (uri) => {
        sent += 1;
        return realShaka.util.AbortableOperation.failed(
          // As its fetch plugin says it: RECOVERABLE, for a refusal too.
          new realShaka.util.Error(1, 1, 1001, uri, status, "", {}, LICENSE),
        );
      });
      const networking = new NetworkingEngine();
      networking.configure({});
      t.after(() => networking.destroy());
      const player = {
        getNetworkingEngine: () => networking,
        addEventListener() {},
        removeEventListener() {},
      } as unknown as ShakaPlayerLike;
      const runtime = realShaka as unknown as ShakaRuntimeLike;
      registerShakaNetworkingFilters(
        player,
        createShakaNetworkingFilters(lesson, runtime),
      );
      const request = NetworkingEngine.makeRequest(["keytest://key"], {
        ...SHAKA_LICENSE_RETRY_DEFAULTS,
        baseDelay: 1,
      });
      await assert.rejects(networking.request(LICENSE, request).promise);
      assert.equal(sent, tries);
    });
  }
});
