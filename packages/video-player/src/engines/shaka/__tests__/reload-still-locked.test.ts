/// <reference types="node" />
/**
 * A locked lesson cannot be drawn into a canvas (the browser gives a page
 * black). Loaded again, its element stays on screen, paused, while the
 * lesson loads into the player's second element; the two change places at
 * the new first frame. Only for the same lesson, and never over an error, a
 * wait for the line, or a player that was stopped, emptied, detached or
 * destroyed.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { setEarlyShakaPreloadSessionForTests } from "../shaka-early-preload";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

/** A video element in the page; it shows a picture once loaded. */
class ScreenMedia extends FakeMedia {
  videoWidth = 1280;
  videoHeight = 720;
  offsetWidth = 640;
  offsetHeight = 360;
  isConnected = true;
  pauses = 0;
  override pause(): void {
    this.pauses += 1;
    this.paused = true;
  }
}

installFakeElementClasses();
const page = globalThis.document as unknown as Record<string, unknown>;
// No canvas here: a clear lesson's still is another file's matter.
page.createElement = () => ({ getContext: () => null });
Object.assign(globalThis, {
  getComputedStyle: (element: FakeMedia) => ({
    visibility: element.style.visibility || "visible",
  }),
});

const lesson = (n: number) => ({
  id: `lesson-${n}`,
  src: `https://x.test/${n}.mpd`,
  drm: {},
});
/** The old element is the picture: shown whatever the host's classes say. */
const isStill = (media: FakeMedia) =>
  media.style.visibility === "visible" && media.style.opacity === "1";
const isHidden = (media: FakeMedia) => media.style.visibility === "hidden";
const isPlain = (media: FakeMedia) =>
  !media.style.visibility && !media.style.opacity;

/** A player showing locked lesson 1, whose next loads wait for `finish`. */
async function playingLesson({ secondElement = true } = {}) {
  const shaka = createFakeShaka();
  const engine = new ShakaVideoEngine({
    runtimeLoader: shaka.runtimeLoader(),
  });
  const first = new ScreenMedia();
  const second = new ScreenMedia();
  await engine.attach(first.asVideo());
  if (secondElement) engine.setStandbyMedia(second.asVideo());
  await engine.load(lesson(1));
  first.paused = false;
  let playsIn: FakeMedia = first;
  engine.on("mediachange", ({ media }) => {
    playsIn = media as unknown as FakeMedia;
  });
  const waiting: ((failure?: unknown) => void)[] = [];
  shaka.hooks.load = () =>
    new Promise<void>((resolve, reject) => {
      waiting.push((failure) => (failure ? reject(failure) : resolve()));
    });
  return {
    shaka,
    engine,
    first,
    second,
    playsIn: () => playsIn,
    /** The players that still hold something. */
    alive: () => shaka.players.filter((player) => !player.dead),
    /** The same lesson again, as the player's own repairs load it. */
    reload: () => engine.load(lesson(1), { startTime: 12 }),
    /** Lets the load that waits (or the next one to) end. */
    finish: async (failure?: unknown) => {
      while (waiting.length === 0) await sleep(1);
      waiting.shift()?.(failure);
    },
    letGo: () => waiting.splice(0).forEach((end) => end()),
    firstFrame: async (media: FakeMedia) => {
      media.dispatchEvent(new Event("loadeddata"));
      await sleep(5);
    },
  };
}

describe("the picture of a locked lesson kept while it is loaded again", () => {
  let open: Awaited<ReturnType<typeof playingLesson>> | null = null;
  const start = async (options?: Parameters<typeof playingLesson>[0]) =>
    (open = await playingLesson(options));
  /** The reload has moved into the second element and waits there. */
  const reloading = async (options?: Parameters<typeof playingLesson>[0]) => {
    const playing = await start(options);
    const loading = playing.reload();
    loading.catch(() => undefined);
    await sleep(20);
    return { ...playing, loading };
  };

  afterEach(async () => {
    open?.letGo();
    await open?.engine.destroy().catch(() => undefined);
    open = null;
    setEarlyShakaPreloadSessionForTests(null);
    delete page.pictureInPictureElement;
    delete page.fullscreenElement;
  });

  it("stays in its own element until the first frame in the second", async () => {
    const { shaka, first, second, playsIn, reload, finish, firstFrame, alive } =
      await start();
    const [old] = shaka.players;
    const loading = reload();
    assert.ok(!isHidden(first), "black at once, as without the change");
    assert.equal(first.pauses, 1, "the old video played on");

    await sleep(20);
    assert.equal(playsIn(), second, "the lesson did not go to the second");
    assert.ok(isStill(first), "the old picture is not shown");
    assert.ok(isHidden(second), "the empty new element is shown");
    assert.equal(alive().length, 2);
    assert.equal(old?.loaded, lesson(1).src, "the old video was loaded again");

    await finish();
    await loading;
    await sleep(5);
    assert.ok(isStill(first), "gone before the new video drew a frame");
    assert.ok(isHidden(second));
    assert.equal(old?.dead, false, "its player went, and its picture with it");

    await firstFrame(second);
    assert.ok(isPlain(first), "the old element stayed up");
    assert.ok(isPlain(second), "the new video is not shown");
    await sleep(5);
    assert.deepEqual(alive(), [shaka.players.at(-1)], "a player was left");
    assert.equal(shaka.players.length, 2, "more players than one reload needs");
    assert.equal(
      shaka.log.filter((line) => line.startsWith("load")).length,
      2,
      "the lesson was loaded more often than without the change",
    );
  });

  it("is kept for a lesson whose keys are on the element only", async () => {
    const { engine, first, second, playsIn, finish } = await start();
    const clear = { id: "lesson-1", src: lesson(1).src };
    void finish();
    await engine.load(clear);
    assert.equal(playsIn(), first);
    Object.assign(first, { mediaKeys: {} });
    const loading = engine.load(clear);
    await sleep(20);
    assert.equal(playsIn(), second);
    assert.ok(isStill(first));
    await finish();
    await loading;
  });

  it("the old element never sounds, and the new one takes its settings", async () => {
    const { engine, first, second } = await start();
    first.volume = 0.4;
    first.muted = true;
    engine.setPlaybackRate(1.5);
    void engine.load(lesson(1)).catch(() => undefined);
    await sleep(20);
    assert.ok(isStill(first));
    assert.deepEqual([second.volume, second.muted], [0.4, true]);
    assert.equal(second.playbackRate, 1.5);
    // A page script, or the browser's media keys, starts it.
    first.paused = false;
    const before = first.pauses;
    // Node's events name no current target; a browser's do.
    first.dispatchEvent(
      Object.defineProperty(new Event("play"), "currentTarget", {
        value: first,
      }),
    );
    assert.equal(first.pauses, before + 1, "the old video was left playing");
  });

  it("what the learner does meanwhile goes to the new video", async () => {
    const { engine, first, second, loading, finish, firstFrame } =
      await reloading();
    const at = first.currentTime;
    engine.seek(40);
    engine.setVolume(0.2);
    engine.setPlaybackRate(2);
    assert.equal(second.currentTime, 40);
    assert.equal(first.currentTime, at, "the still moved");
    assert.equal(second.volume, 0.2);
    assert.ok(isStill(first), "a seek took the picture away");
    await finish();
    await loading;
    await firstFrame(second);
    assert.equal(second.playbackRate, 2);
    assert.equal(second.volume, 0.2);
    assert.ok(isPlain(first));
  });

  it("is never kept for another lesson", async () => {
    const { engine, first, second, playsIn, finish, alive } = await start();
    const loading = engine.load(lesson(2));
    assert.ok(isHidden(first), "the old lesson's picture stayed");
    await sleep(20);
    assert.equal(playsIn(), first);
    assert.ok(isPlain(second));
    assert.equal(alive().length, 1);
    await finish();
    await loading;
  });

  it("goes at once when another lesson is opened meanwhile", async () => {
    const { engine, first, second, finish, alive, shaka } = await reloading();
    assert.ok(isStill(first));

    const next = engine.load(lesson(2));
    assert.ok(isPlain(first), "the old lesson's picture stayed");
    await finish();
    await finish();
    await next;
    await sleep(5);
    assert.ok(isPlain(first));
    assert.ok(isPlain(second));
    assert.deepEqual(alive(), [shaka.players[1]], "a player was left");
  });

  it("goes before the error of a reload that fails", async () => {
    const { engine, first, loading, finish, alive } = await reloading();
    const stillAtError: boolean[] = [];
    engine.on("error", () => stillAtError.push(isStill(first)));

    await finish(new Error("the key is refused"));
    await assert.rejects(loading);
    assert.deepEqual(stillAtError, [false]);
    assert.ok(isPlain(first));
    await sleep(5);
    assert.equal(alive().length, 1, "the old player was left");
  });

  it("goes with an error after the load, before the first frame", async () => {
    const { engine, first, loading, finish } = await reloading();
    await finish();
    await loading;
    assert.ok(isStill(first));

    const stillAtError: boolean[] = [];
    engine.on("error", () => stillAtError.push(isStill(first)));
    (engine as unknown as { emitError(error: unknown): void }).emitError(
      new Error("the key was refused"),
    );
    assert.deepEqual(stillAtError, [false]);
  });

  it("goes when the reload waits for the line", async () => {
    const { engine, first, loading, finish, alive } = await reloading();
    const stillAtRetry: boolean[] = [];
    engine.on("streamingretry", () => stillAtRetry.push(isStill(first)));

    // A request that failed on the network: the load is tried again.
    await finish({ category: 1, severity: 2, code: 1002, data: [] });
    await sleep(20);
    assert.deepEqual(stillAtRetry, [false]);
    await sleep(1_500);
    assert.ok(isPlain(first), "a still over the message of the wait");
    assert.equal(alive().length, 1);
    await finish();
    await loading;
  });

  for (const leave of ["stop", "unload", "detach", "destroy"] as const) {
    it(`goes at once on ${leave}`, async () => {
      const { engine, first, shaka } = await reloading();
      assert.ok(isStill(first));

      const left = engine[leave]();
      assert.ok(isPlain(first), "the old picture stayed");
      await left;
      await sleep(5);
      assert.equal(shaka.players[0]?.dead, true, "the old player was left");
    });
  }

  it("goes when the second element is taken away", async () => {
    const { engine, first, shaka } = await reloading();
    engine.setStandbyMedia(null);
    assert.ok(isPlain(first));
    await sleep(5);
    assert.equal(shaka.players[0]?.dead, true);
  });

  it("goes after ten seconds, however long the load takes", async (t) => {
    const { first, second, reload, finish, alive } = await start();
    const limits: (() => void)[] = [];
    const { setTimeout } = window;
    t.mock.method(window, "setTimeout", ((run: () => void, ms: number) =>
      ms === 10_000
        ? limits.push(run)
        : setTimeout(run, ms)) as unknown as typeof window.setTimeout);
    const again = reload();
    await sleep(20);
    assert.ok(isStill(first));
    limits.forEach((run) => run());
    assert.ok(isPlain(first));
    assert.ok(isPlain(second), "the new video stayed hidden");
    await sleep(5);
    assert.equal(alive().length, 1);
    await finish();
    await again;
  });

  it("goes on a second reload during the first, and nothing is left", async () => {
    const { first, second, playsIn, reload, finish, alive, shaka } =
      await reloading();
    const again = reload();
    assert.ok(isPlain(first), "the picture of two loads ago stayed");
    await finish();
    await finish();
    await again;
    await sleep(5);
    assert.equal(playsIn(), second);
    assert.ok(isPlain(second));
    assert.deepEqual(alive(), [shaka.players[1]]);
  });

  it("has its way out when the old player fails as the elements change", async () => {
    const { shaka, first, second, reload, finish, firstFrame, alive } =
      await start();
    const [old] = shaka.players;
    assert.ok(old);
    old.configure = () => {
      throw new Error("destroyed");
    };
    const loading = reload();
    await finish();
    await loading.catch(() => undefined);
    await firstFrame(second);
    assert.ok(isPlain(first), "the old picture is stuck on screen");
    assert.ok(isPlain(second));
    await sleep(5);
    assert.equal(alive().length, 1);
  });

  it("is kept again on the next reload, back in the first element", async () => {
    const { first, second, playsIn, reload, loading, finish, firstFrame } =
      await reloading();
    await finish();
    await loading;
    await firstFrame(second);

    const again = reload();
    await sleep(20);
    assert.equal(playsIn(), first);
    assert.ok(isStill(second));
    assert.ok(isHidden(first));
    await finish();
    await again;
    await firstFrame(first);
    assert.ok(isPlain(first));
    assert.ok(isPlain(second));
  });

  it("is black as before when the second element cannot be had in time", async () => {
    const { shaka, first, playsIn, reload, finish, alive } = await start();
    shaka.timing.attachMs = 1_200;
    const loading = reload();
    await sleep(1_100);
    assert.equal(playsIn(), first);
    assert.ok(isHidden(first), "the old picture stayed without a limit");
    await finish();
    await loading;
    assert.ok(isPlain(first));
    await sleep(200);
    assert.equal(alive().length, 1, "the player made for it was left");
  });

  describe("is black as before", () => {
    const today = async (
      prepare: (playing: Awaited<ReturnType<typeof playingLesson>>) => unknown,
      options?: Parameters<typeof playingLesson>[0],
    ) => {
      const playing = await start(options);
      const { shaka, first, second, playsIn, reload, finish } = playing;
      const source = (await prepare(playing)) as ReturnType<typeof lesson>;
      const loading = source ? playing.engine.load(source) : reload();
      assert.ok(isHidden(first), "the old picture stayed");
      await sleep(20);
      assert.equal(playsIn(), first);
      assert.equal(shaka.players.length, 1, "a second player was made");
      await finish();
      await loading;
      assert.ok(isPlain(first));
      assert.ok(isPlain(second));
    };

    it("when it is switched off", () =>
      today(async ({ engine, finish }) => {
        const off = { ...lesson(1), streaming: { keepPictureOnReload: false } };
        void finish();
        await engine.load(off);
        return off;
      }));
    it("without a second element", () =>
      today(() => undefined, { secondElement: false }));
    it("in picture-in-picture", () =>
      today(({ first }) => {
        page.pictureInPictureElement = first;
      }));
    it("when the video itself is full screen", () =>
      today(({ first }) => {
        page.fullscreenElement = first;
      }));
    it("in an iPhone's own full screen", () =>
      today(({ first }) => {
        Object.assign(first, { webkitDisplayingFullscreen: true });
      }));
    it("when the video has drawn nothing", () =>
      today(({ first }) => {
        first.readyState = 1;
      }));
    it("on Apple's browsers", async (t) => {
      Object.defineProperty(navigator, "vendor", {
        value: "Apple Computer, Inc.",
        configurable: true,
      });
      t.after(() => delete (navigator as { vendor?: string }).vendor);
      await today(() => undefined);
    });
    it("when the next lesson is prepared in the second element", () =>
      today(({ second }) => {
        setEarlyShakaPreloadSessionForTests({
          manifestUrl: lesson(2).src,
          mediaKey: "lesson-2",
          player: null,
          preloadPromise: null,
          consumed: false,
          speculative: true,
          ready: Promise.resolve(),
          standby: {
            media: second.asVideo(),
            ready: Promise.resolve(true),
            isReady: true,
          },
        });
      }));
  });
});
