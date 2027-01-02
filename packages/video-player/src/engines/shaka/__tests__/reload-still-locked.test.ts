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

import { VideoEngineError } from "../../../core/errors";
import { secondElement } from "../reload-still";
import { shakaLicenceWait, type ShakaPlayerLike } from "../shaka-internal";
import {
  getEarlyShakaPreloadSession,
  setEarlyShakaPreloadSessionForTests,
} from "../shaka-early-preload";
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
  plays = 0;
  override async play(): Promise<void> {
    this.plays += 1;
    this.paused = false;
  }
  override pause(): void {
    this.pauses += 1;
    this.paused = true;
  }
}

installFakeElementClasses();
const page = globalThis.document as unknown as Record<string, unknown>;
// The page paints: the new video is shown at the next painting.
Object.assign(window, {
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
});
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

/**
 * Waits for what has to happen first, not a fixed time: on a busy machine a
 * reload had not begun after 20 ms. What never happens is given up on, and
 * the checks after it fail.
 */
async function until(happened: () => boolean): Promise<void> {
  const end = Date.now() + 5_000;
  while (!happened() && Date.now() < end) await sleep(1);
}

/** A player showing locked lesson 1, whose next loads wait for `finish`. */
async function playingLesson({ secondElement = true } = {}) {
  const shaka = createFakeShaka();
  shaka.tracks.push(
    ...[360, 720, 1080].map((height, index) => ({
      id: index + 1,
      height,
      bandwidth: height * 2_000,
      active: height === 1080,
    })),
  );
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
  let started = 0;
  let loader: unknown = null;
  shaka.hooks.load = (player) =>
    new Promise<void>((resolve, reject) => {
      started += 1;
      loader = player;
      waiting.push((failure) => (failure ? reject(failure) : resolve()));
    });
  return {
    shaka,
    engine,
    first,
    second,
    playsIn: () => playsIn,
    /** The loads begun since the lesson first played. */
    started: () => started,
    /** The player of the newest load, as the engine holds it. */
    loader: () => loader as ShakaPlayerLike,
    /** The players that still hold something. */
    alive: () => shaka.players.filter((player) => !player.dead),
    /** The same lesson again, as the player's own repairs load it. */
    reload: () => engine.load(lesson(1), { startTime: 12 }),
    /** Lets the load that waits (or the next one to) end. */
    finish: async (failure?: unknown) => {
      while (waiting.length === 0) await sleep(1);
      waiting.shift()?.(failure);
    },
    /** A load has begun and waits for `finish`. */
    begun: () => until(() => waiting.length > 0),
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
    await playing.begun();
    return { ...playing, loading };
  };

  afterEach(async () => {
    open?.letGo();
    await open?.engine.destroy().catch(() => undefined);
    open = null;
    setEarlyShakaPreloadSessionForTests(null);
    secondElement.refused = false;
    delete page.pictureInPictureElement;
    delete page.fullscreenElement;
  });

  it("stays in its own element until the first frame in the second", async () => {
    const playing = await start();
    const { shaka, first, second, playsIn, finish, firstFrame, alive } =
      playing;
    const [old] = shaka.players;
    const loading = playing.reload();
    assert.ok(!isHidden(first), "black at once, as without the change");
    assert.equal(first.pauses, 1, "the old video played on");

    await playing.begun();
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
    const { engine, first, second, playsIn, begun, finish } = await start();
    const clear = { id: "lesson-1", src: lesson(1).src };
    void finish();
    await engine.load(clear);
    assert.equal(playsIn(), first);
    Object.assign(first, { mediaKeys: {} });
    const loading = engine.load(clear);
    await begun();
    assert.equal(playsIn(), second);
    assert.ok(isStill(first));
    await finish();
    await loading;
  });

  it("the old element never sounds, and the new one takes its settings", async () => {
    const { engine, first, second, begun } = await start();
    first.volume = 0.4;
    first.muted = true;
    engine.setPlaybackRate(1.5);
    void engine.load(lesson(1)).catch(() => undefined);
    await begun();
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
    const { engine, first, second, playsIn, begun, finish, alive } =
      await start();
    const loading = engine.load(lesson(2));
    assert.ok(isHidden(first), "the old lesson's picture stayed");
    await begun();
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

    // The first may be the second element's: tried once more the old way.
    await finish(new Error("the lesson is refused"));
    await finish(new Error("the lesson is refused"));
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
    await until(() => stillAtRetry.length > 0);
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
    const { first, second, reload, begun, finish, alive } = await start();
    const limits: (() => void)[] = [];
    const { setTimeout } = window;
    t.mock.method(window, "setTimeout", ((run: () => void, ms: number) =>
      ms === 10_000
        ? limits.push(run)
        : setTimeout(run, ms)) as unknown as typeof window.setTimeout);
    const again = reload();
    await begun();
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
    old.getNetworkingEngine = () => {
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

  it("needs no frame callback from the hidden new video", async () => {
    const { first, second, loading, finish, firstFrame } = await reloading();
    // Chrome calls back for no frame of a video that is out of sight.
    second.requestVideoFrameCallback = () => 0;
    await finish();
    await loading;
    await firstFrame(second);
    assert.ok(isPlain(first), "the sound ran on under the old picture");
    assert.ok(isPlain(second));
  });

  it("the old player fetches nothing more while its picture is kept", async () => {
    const { shaka } = await reloading();
    await assert.rejects(shaka.players[0]!.networking.requestHeaders());
    await shaka.players[1]!.networking.requestHeaders();
  });

  describe("two that want the second element at once", () => {
    /** Slow enough that the second comes while the first still attaches. */
    const slow = async () => {
      const playing = await start();
      playing.shaka.timing.attachMs = 50;
      playing.shaka.timing.destroyMs = 30;
      playing.shaka.hooks.load = undefined;
      return playing;
    };
    /** No element holds the video of a player that is gone, or of two. */
    const sound = ({
      shaka,
      first,
      second,
    }: Awaited<ReturnType<typeof slow>>) => {
      for (const media of [first, second]) {
        const holders = shaka.players.filter(
          (player) => !player.dead && player.media === media,
        );
        assert.ok(holders.length <= 1, "two players in one element");
        const [holder] = holders;
        if (holder) assert.equal(media.src, `blob:${holder.id}`);
      }
    };

    it("a second reload while the first still attaches", async () => {
      const playing = await slow();
      const { reload, playsIn, alive, shaka } = playing;
      reload().catch(() => undefined);
      await sleep(20);
      await reload();
      assert.ok(playsIn().src.startsWith("blob:"), "it plays in nothing");
      await playing.firstFrame(playsIn());
      await sleep(1_300);
      sound(playing);
      const [last] = alive();
      assert.equal(alive().length, 1);
      assert.equal(playsIn().src, `blob:${last?.id}`, "its video was emptied");
      assert.equal(last?.loaded, lesson(1).src);
      assert.ok(shaka.players.length <= 3);
    });

    for (const order of ["after", "before"] as const) {
      it(`the next lesson prepared just ${order} the reload takes it`, async () => {
        const playing = await slow();
        const { engine, shaka, second, reload, playsIn } = playing;
        const loading = reload();
        // "before": in the same turn, ahead of the reload reaching for it.
        if (order === "after") await sleep(10);
        const prepared = shaka.preload(lesson(2));
        const session = getEarlyShakaPreloadSession();
        void (
          engine as unknown as { prepareStandby(session: unknown): unknown }
        ).prepareStandby(session);
        await sleep(100);
        second.dispatchEvent(new Event("loadeddata"));
        await loading;
        await sleep(1_300);
        sound(playing);
        assert.equal(playsIn(), playing.first, "the reload took it anyway");
        // (A reload the old way gives up the next lesson's preload, as ever.)
        assert.equal(
          shaka.players.filter((player) => !player.dead).length,
          1,
          "a player was left",
        );
        assert.ok(
          !session?.standby?.isReady || second.src === `blob:${prepared.id}`,
          "the next lesson counts as ready in an emptied element",
        );
      });
    }
  });

  describe("when the second element lets the reload down", () => {
    const refusal = { category: 3, severity: 2, code: 3016, data: [] };
    /** The next reload is black, in the element that plays. */
    const oldWayFromNowOn = async ({
      shaka,
      reload,
      finish,
      playsIn,
    }: Awaited<ReturnType<typeof reloading>>) => {
      const made = shaka.players.length;
      const playedIn = playsIn();
      playedIn.readyState = 4;
      const again = reload();
      assert.ok(isHidden(playedIn), "the second element was tried again");
      await finish();
      await again;
      assert.equal(playsIn(), playedIn);
      assert.equal(shaka.players.length, made);
    };

    it("a failed load there is made once more the old way, unsaid", async () => {
      const playing = await reloading();
      const { engine, shaka, first, second, loading, finish, alive } = playing;
      const told: unknown[] = [];
      engine.on("error", ({ error }) => told.push(error.code));
      engine.on("streamingretry", () => told.push("wait"));

      second.currentSrc = "blob:";
      await finish(refusal);
      await playing.begun();
      assert.ok(isPlain(first), "the old picture stayed over the failure");
      assert.ok(isHidden(second), "not black as an old reload is");
      await finish();
      await loading;
      assert.deepEqual(told, [], "the learner was told of it");
      assert.ok(isPlain(second));
      assert.deepEqual(alive(), [shaka.players[1]]);
      assert.equal(
        shaka.log.filter((line) => line.startsWith("load")).length,
        2,
        "loaded more than once more",
      );
      await oldWayFromNowOn(playing);
    });

    it("a second failure is the lesson's own", async () => {
      const { engine, loading, finish } = await reloading();
      const told: unknown[] = [];
      engine.on("error", ({ error }) => told.push(error.code));
      await finish(refusal);
      await finish(refusal);
      await assert.rejects(loading);
      assert.equal(told.length, 1);
    });

    it("a refused licence is not asked for again", async () => {
      const { engine, shaka, loading, finish } = await reloading();
      const told: unknown[] = [];
      engine.on("error", ({ error }) => told.push(error.code));
      await finish({ category: 6, severity: 2, code: 6007, data: [{}, 403] });
      await assert.rejects(loading);
      await sleep(20);
      assert.deepEqual(told, ["SHAKA_6007"]);
      assert.equal(shaka.players[1]?.loaded, lesson(1).src);
      assert.equal(secondElement.refused, false);
    });

    it("a media error before its first frame: once more the old way, no ladder", async () => {
      const playing = await reloading();
      const { engine, shaka, first, second, loading, finish } = playing;
      const told: unknown[] = [];
      engine.on("error", ({ error }) => told.push(error.code));
      await finish();
      await loading;
      assert.ok(isStill(first));
      const loads = () =>
        shaka.log.filter((line) => line.startsWith("load")).length;
      const before = loads();
      const marks = () =>
        performance
          .getEntriesByType("mark")
          .filter(({ name }) => /^veo:(decode|media)-recovery/u.test(name))
          .length;
      const marked = marks();
      second.currentSrc = "blob:";
      const mended = (
        engine as unknown as {
          recoverFromMediaFailure(error: VideoEngineError): boolean;
        }
      ).recoverFromMediaFailure(
        new VideoEngineError({
          category: "MEDIA",
          code: "MEDIA_ERR_DECODE",
          message: "decode",
          fatal: true,
        }),
      );
      assert.equal(mended, true);
      assert.ok(isPlain(first), "the old picture stayed");
      assert.ok(isHidden(second));
      await finish();
      await sleep(20);
      assert.equal(loads(), before + 1);
      assert.deepEqual(told, []);
      assert.equal(marks(), marked, "the lesson's own repairs ran");
      await oldWayFromNowOn(playing);
    });

    const decodeError = () =>
      new VideoEngineError({
        category: "MEDIA",
        code: "MEDIA_ERR_DECODE",
        message: "decode",
        fatal: true,
      });
    const report = (engine: ShakaVideoEngine) =>
      (
        engine as unknown as {
          recoverFromMediaFailure(error: VideoEngineError): boolean;
        }
      ).recoverFromMediaFailure(decodeError());
    const loads = (shaka: ReturnType<typeof createFakeShaka>) =>
      shaka.log.filter((line) => line.startsWith("load")).length;

    for (const paused of [false, true]) {
      it(`the plain repeat keeps the quality picked by hand and the speed${paused ? ", and a pause" : ""}`, async () => {
        const playing = await start();
        const { engine, shaka, second, reload, finish } = playing;
        const picked = engine
          .getQualities()
          .find(({ height }) => height === 720);
        assert.ok(picked);
        engine.selectQuality(picked.id);
        engine.setPlaybackRate(1.5);
        await engine.play();
        const loading = reload();
        await playing.begun();
        const picks: unknown[] = [];
        Object.assign(shaka.players[1]!, {
          selectVariantTrack: (track: { height: number }) =>
            picks.push(track.height),
        });
        await finish();
        await loading;
        if (paused) engine.pause();
        else await engine.play();
        second.playbackRate = 1;
        const plays = second.plays;

        assert.equal(report(engine), true);
        await finish();
        await sleep(30);
        assert.deepEqual(picks.at(-1), 720, "the picked quality was lost");
        assert.equal(second.playbackRate, 1.5, "the speed was lost");
        assert.equal(second.plays > plays, !paused);
      });
    }

    describe("told by Shaka's error event, not by the load", () => {
      const refused = { category: 6, severity: 2, code: 6003, data: [] };
      const event = (
        shaka: ReturnType<typeof createFakeShaka>,
        detail: object,
      ) => shaka.players[1]!.listeners.get("error")?.({ detail });
      const listening = async () => {
        const playing = await reloading();
        const told: unknown[] = [];
        playing.engine.on("error", ({ error }) => told.push(error.code));
        return { ...playing, told };
      };

      it("the event first, then the load's own failure", async () => {
        const { shaka, started, loading, finish, told } = await listening();
        const before = started();
        event(shaka, refused);
        await until(() => started() > before);
        await sleep(20);
        assert.equal(started(), before + 1, "no plain repeat");
        await finish(refused);
        await finish();
        await loading;
        await sleep(20);
        assert.deepEqual(told, [], "an error card where the repeat was meant");
        assert.equal(started(), before + 1, "repeated more than once");
        assert.equal(secondElement.refused, true);
      });

      it("the load's failure first, then the event", async () => {
        const { engine, shaka, started, loading, finish, told } =
          await listening();
        const before = started();
        await finish(refused);
        await until(() => started() > before);
        event(shaka, refused);
        await sleep(20);
        assert.equal(started(), before + 1);
        await finish();
        await loading;
        assert.deepEqual(told, []);
        assert.equal(engine.getSnapshot().error, null);
      });

      it("the event alone, after the load", async () => {
        const { engine, shaka, started, loading, finish, told } =
          await listening();
        await finish();
        await loading;
        const before = started();
        event(shaka, refused);
        await finish();
        await sleep(30);
        assert.equal(started(), before + 1);
        assert.deepEqual(told, []);
        assert.equal(engine.getSnapshot().error, null);
      });

      it("a refused licence and the network stay what they were", async () => {
        const { shaka, started, loading, finish, told } = await listening();
        await finish();
        await loading;
        const before = started();
        event(shaka, { category: 1, severity: 1, code: 1002, data: [] });
        event(shaka, { category: 6, severity: 2, code: 6007, data: [{}, 403] });
        await sleep(30);
        assert.equal(started(), before, "repeated for it");
        assert.ok(told.includes("SHAKA_6007"), "the refusal was not shown");
        assert.equal(secondElement.refused, false);
      });
    });

    describe("a seek made while the second element loads", () => {
      /** Where each load of the second element's player was told to start. */
      const places = (shaka: ReturnType<typeof createFakeShaka>) => {
        const player = shaka.players[1]!;
        const seen: unknown[] = [];
        const load = player.load;
        Object.assign(player, {
          load(this: unknown, asset: unknown, startTime: unknown) {
            seen.push(startTime);
            return load.call(this as typeof player, asset);
          },
        });
        return seen;
      };

      it("is where the plain repeat starts after a media error", async () => {
        const { engine, shaka, finish } = await reloading();
        const seen = places(shaka);
        engine.seek(40);
        report(engine);
        await finish();
        await finish();
        await sleep(30);
        assert.deepEqual(seen, [40]);
      });

      it("is where it starts after a failed load", async () => {
        const { engine, shaka, loading, finish } = await reloading();
        const seen = places(shaka);
        engine.seek(40);
        await finish(refusal);
        await finish();
        await loading;
        assert.deepEqual(seen, [40]);
      });

      it("without one it starts where the reload was to start", async () => {
        const { engine, shaka, finish } = await reloading();
        const seen = places(shaka);
        report(engine);
        await finish();
        await finish();
        await sleep(30);
        assert.deepEqual(seen, [12]);
      });
    });

    describe("no frame and no error within the limit", () => {
      /** Reloading in the second element, the limit's timer in hand. */
      const stalled = async (t: {
        mock: { method: (...a: never[]) => unknown };
      }) => {
        const playing = await start();
        const limits: (() => void)[] = [];
        const { setTimeout } = window;
        (t.mock.method as (...a: unknown[]) => unknown)(window, "setTimeout", ((
          run: () => void,
          ms: number,
        ) =>
          ms === 10_000
            ? limits.push(run)
            : setTimeout(run, ms)) as unknown as typeof window.setTimeout);
        const loading = playing.reload();
        await playing.begun();
        return {
          ...playing,
          loading,
          limit: () => limits.forEach((run) => run()),
        };
      };

      it("is loaded once more the old way, and once only", async (t) => {
        const { engine, shaka, first, second, loading, finish, limit } =
          await stalled(t);
        const told: unknown[] = [];
        engine.on("error", ({ error }) => told.push(error.code));
        await finish();
        await loading;
        const before = loads(shaka);
        second.currentSrc = "blob:";
        limit();
        assert.ok(isPlain(first));
        assert.ok(isHidden(second), "the empty element was left on screen");
        // The watchdog reports the same stall.
        report(engine);
        await finish();
        await sleep(30);
        assert.equal(loads(shaka), before + 1);
        assert.deepEqual(
          told.filter((code) => code !== "MEDIA_ERR_DECODE"),
          [],
        );
        assert.equal(secondElement.refused, true);
      });

      it("not twice when the watchdog reported first", async (t) => {
        const { engine, shaka, loading, finish, limit } = await stalled(t);
        await finish();
        await loading;
        const before = loads(shaka);
        report(engine);
        limit();
        await finish();
        await sleep(30);
        assert.equal(loads(shaka), before + 1);
      });

      it("not for a load still on its way", async (t) => {
        const { second, started, loading, finish, limit } = await stalled(t);
        const before = started();
        limit();
        assert.ok(isPlain(second), "black as an old reload, not loaded anew");
        await sleep(30);
        assert.equal(started(), before, "the load was started over");
        await finish();
        await loading;
      });

      it("not while the key is on its way", async (t) => {
        const { loader, started, loading, finish, limit } = await stalled(t);
        await finish();
        await loading;
        const before = started();
        shakaLicenceWait(loader()).askedAt = Date.now();
        limit();
        await sleep(30);
        assert.equal(started(), before);
      });
    });

    it("the same error after its first frame is the lesson's own", async () => {
      const { engine, second, loading, finish, firstFrame } = await reloading();
      await finish();
      await loading;
      await firstFrame(second);
      (
        engine as unknown as {
          recoverFromMediaFailure(error: VideoEngineError): boolean;
        }
      ).recoverFromMediaFailure(
        new VideoEngineError({
          category: "MEDIA",
          code: "MEDIA_ERR_DECODE",
          message: "decode",
          fatal: true,
        }),
      );
      assert.equal(secondElement.refused, false);
    });

    it("the ten second limit ends its use on this page", async (t) => {
      const playing = await start();
      const limits: (() => void)[] = [];
      const { setTimeout } = window;
      t.mock.method(window, "setTimeout", ((run: () => void, ms: number) =>
        ms === 10_000
          ? limits.push(run)
          : setTimeout(run, ms)) as unknown as typeof window.setTimeout);
      const loading = playing.reload();
      await playing.begun();
      limits.forEach((run) => run());
      await playing.finish();
      await loading;
      await oldWayFromNowOn({ ...playing, loading });
    });

    it("a still taken away for another reason does not", async () => {
      const { engine, finish, loading } = await reloading();
      const next = engine.load(lesson(2));
      await finish();
      await finish();
      await Promise.all([loading, next]);
      assert.equal(secondElement.refused, false);
    });
  });

  it("is kept again on the next reload, back in the first element", async () => {
    const playing = await reloading();
    const { first, second, playsIn, loading, finish, firstFrame } = playing;
    await finish();
    await loading;
    await firstFrame(second);

    const again = playing.reload();
    await playing.begun();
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
      await playing.begun();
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
    it("on a phone or tablet", async (t) => {
      Object.defineProperty(navigator, "userAgentData", {
        value: { mobile: true },
        configurable: true,
      });
      t.after(
        () => delete (navigator as { userAgentData?: unknown }).userAgentData,
      );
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
