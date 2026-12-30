/// <reference types="node" />
/**
 * The last picture stays on screen while the same lesson is loaded again,
 * and only then: never over another lesson, an error, a wait for the line,
 * or a player that was stopped, emptied, detached or destroyed.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

/** The page's canvases: those laid beside a video, and every one made. */
const page = {
  shown: new Set<FakeCanvas>(),
  made: [] as FakeCanvas[],
  drawThrows: false,
};

class FakeCanvas {
  width = 300;
  height = 150;
  drawn: unknown = null;
  readonly style: Record<string, string> = {};
  readonly attributes: Record<string, string> = {};
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }
  getContext() {
    return {
      drawImage: (image: unknown) => {
        if (page.drawThrows) throw new Error("cannot draw this video");
        this.drawn = image;
      },
    };
  }
  remove(): void {
    page.shown.delete(this);
  }
}

/** A video element in the page, showing a picture once loaded. */
class ScreenMedia extends FakeMedia {
  videoWidth = 1280;
  videoHeight = 720;
  offsetLeft = 0;
  offsetTop = 0;
  offsetWidth = 640;
  offsetHeight = 360;
  isConnected = true;
  after(canvas: FakeCanvas): void {
    page.shown.add(canvas);
  }
}

installFakeElementClasses();
Object.assign(globalThis, {
  document: {
    createElement: () => {
      const canvas = new FakeCanvas();
      page.made.push(canvas);
      return canvas;
    },
  },
  getComputedStyle: (element: FakeMedia) => ({
    visibility: element.style.visibility || "visible",
    objectFit: "contain",
    objectPosition: "50% 50%",
  }),
});

const lesson = (n: number) => ({
  id: `lesson-${n}`,
  src: `https://x.test/${n}.mpd`,
});
const still = () => [...page.shown][0];
const freed = (canvas: FakeCanvas | undefined) =>
  canvas?.width === 0 && canvas.height === 0;

/** A player showing lesson 1, whose next loads wait for `finish`. */
async function playingLesson() {
  const shaka = createFakeShaka();
  const engine = new ShakaVideoEngine({
    runtimeLoader: shaka.runtimeLoader(),
  });
  const media = new ScreenMedia();
  await engine.attach(media.asVideo());
  await engine.load(lesson(1));
  const player = shaka.players.at(-1);
  assert.ok(player);
  const load = player.load.bind(player);
  const waiting: ((failure?: unknown) => void)[] = [];
  player.load = async (asset: unknown) => {
    await new Promise<void>((resolve, reject) => {
      waiting.push((failure) => (failure ? reject(failure) : resolve()));
    });
    await load(asset);
  };
  return {
    engine,
    media,
    /** The same lesson again, as the player's own repairs load it. */
    reload: () => engine.load(lesson(1), { startTime: 12 }),
    /** Lets the load that waits (or the next one to) end. */
    finish: async (failure?: unknown) => {
      while (waiting.length === 0) await sleep(1);
      waiting.shift()?.(failure);
    },
    letGo: () => waiting.splice(0).forEach((end) => end()),
    firstFrame: async () => {
      media.dispatchEvent(new Event("loadeddata"));
      await sleep(5);
    },
  };
}

describe("the picture kept while the same lesson is loaded again", () => {
  let open: Awaited<ReturnType<typeof playingLesson>> | null = null;
  const start = async () => (open = await playingLesson());

  afterEach(async () => {
    open?.letGo();
    await open?.engine.destroy().catch(() => undefined);
    open = null;
    page.shown.clear();
    page.made.length = 0;
    page.drawThrows = false;
  });

  it("stays until the first frame of the reloaded video", async () => {
    const { media, reload, finish, firstFrame } = await start();
    const loading = reload();
    const canvas = still();
    assert.ok(canvas, "no still while the lesson loads again");
    assert.equal(canvas.drawn, media);
    assert.deepEqual([canvas.width, canvas.height], [1280, 720]);
    assert.equal(canvas.attributes["aria-hidden"], "true");
    assert.equal(canvas.style.pointerEvents, "none");
    assert.equal(canvas.style.objectFit, "contain");
    assert.deepEqual(
      [canvas.style.width, canvas.style.height],
      ["640px", "360px"],
    );

    await finish();
    await loading;
    await sleep(5);
    assert.equal(still(), canvas, "gone before the new video drew a frame");

    await firstFrame();
    assert.equal(page.shown.size, 0, "still up after the first frame");
    assert.ok(freed(canvas), "its memory was not given back");
  });

  it("stays while the new video has a frame but is still hidden", async () => {
    const { media, reload, finish, firstFrame } = await start();
    const loading = reload();
    await firstFrame();
    assert.equal(media.style.visibility, "hidden");
    assert.equal(page.shown.size, 1, "gone over a hidden video");

    await finish();
    await loading;
    await sleep(5);
    assert.equal(page.shown.size, 0);
  });

  it("is never taken for another lesson", async () => {
    const { engine, finish } = await start();
    const loading = engine.load(lesson(2));
    assert.equal(page.made.length, 0);
    await finish();
    await loading;
  });

  // A lesson's id is its place in the course: after the lessons are put in
  // another order, or a video is replaced, it stands for another video.
  it("is never taken for another video under the same id", async () => {
    const { engine, finish } = await start();
    const other = engine.load({ ...lesson(1), src: lesson(2).src });
    await sleep(5);
    assert.equal(page.shown.size, 0);
    await finish();
    await other;
  });

  it("stays when only the token in the address is new", async () => {
    const { engine, finish } = await start();
    const withToken = (token: string) => ({
      ...lesson(1),
      src: `https://x.test/t/${token}/1.mpd`,
    });
    const first = engine.load(withToken("k.1.folder1.old"));
    await finish();
    await first;
    page.shown.clear();
    const again = engine.load(withToken("k.2.folder1.new"));
    await sleep(5);
    assert.equal(page.shown.size, 1);
    await finish();
    await again;
  });

  it("is not taken from a video with keys attached", async () => {
    const { media, reload, finish } = await start();
    Object.assign(media, { mediaKeys: {} });
    const again = reload();
    await sleep(5);
    assert.equal(page.shown.size, 0);
    await finish();
    await again;
  });

  it("goes at once when another lesson is opened meanwhile", async () => {
    const { engine, reload, finish } = await start();
    void reload().catch(() => undefined);
    const canvas = still();
    assert.ok(canvas);

    const next = engine.load(lesson(2));
    assert.equal(page.shown.size, 0, "the old lesson's picture stayed");
    assert.ok(freed(canvas));
    await finish();
    await next;
    assert.equal(page.made.length, 1);
  });

  it("goes before the error of a reload that fails", async () => {
    const { engine, reload, finish } = await start();
    const stillsAtError: number[] = [];
    engine.on("error", () => stillsAtError.push(page.shown.size));
    const loading = reload();
    assert.equal(page.shown.size, 1);

    await finish(new Error("the lesson is refused"));
    await assert.rejects(loading);
    assert.deepEqual(stillsAtError, [0]);
    assert.equal(page.shown.size, 0);
    assert.ok(freed(page.made[0]));
  });

  it("goes when the reload waits for the line, and is not taken again", async () => {
    const { engine, reload, finish } = await start();
    const stillsAtRetry: number[] = [];
    engine.on("streamingretry", () => stillsAtRetry.push(page.shown.size));
    const loading = reload();
    assert.equal(page.shown.size, 1);

    // A request that failed on the network: the load is tried again.
    await finish({ category: 1, severity: 2, code: 1002, data: [] });
    await sleep(20);
    assert.deepEqual(stillsAtRetry, [0]);
    await sleep(1_500);
    await finish();
    await loading;
    assert.equal(page.made.length, 1, "a still over the message of the wait");
  });

  it("goes with an error after the load, before the first frame", async () => {
    const { engine, reload, finish } = await start();
    const loading = reload();
    await finish();
    await loading;
    assert.equal(page.shown.size, 1);

    const stillsAtError: number[] = [];
    engine.on("error", () => stillsAtError.push(page.shown.size));
    (engine as unknown as { emitError(error: unknown): void }).emitError(
      new Error("stuck"),
    );
    assert.deepEqual(stillsAtError, [0]);
  });

  for (const leave of ["stop", "unload", "detach", "destroy"] as const) {
    it(`goes at once on ${leave}`, async () => {
      const { engine, reload } = await start();
      void reload().catch(() => undefined);
      const canvas = still();
      assert.ok(canvas);

      const left = engine[leave]();
      assert.equal(page.shown.size, 0);
      assert.ok(freed(canvas));
      await left;
    });
  }

  it("goes after ten seconds, however long the load takes", async (t) => {
    const { reload, finish } = await start();
    const limits: (() => void)[] = [];
    const { setTimeout } = window;
    t.mock.method(window, "setTimeout", ((run: () => void, ms: number) =>
      ms === 10_000
        ? limits.push(run)
        : setTimeout(run, ms)) as unknown as typeof window.setTimeout);
    const again = reload();
    await sleep(5);
    assert.equal(page.shown.size, 1);
    limits.forEach((run) => run());
    assert.equal(page.shown.size, 0);
    assert.ok(freed(page.made.at(-1)));
    await finish();
    await again;
  });

  it("gives way to a new one on a second reload", async () => {
    const { reload, finish, firstFrame } = await start();
    const first = reload();
    const old = still();
    await finish();
    await first;

    const second = reload();
    assert.equal(page.shown.size, 1);
    assert.notEqual(still(), old);
    assert.ok(freed(old), "the first still was not given back");
    await finish();
    await second;
    await firstFrame();
    assert.equal(page.shown.size, 0);
  });

  it("is not taken from a video that has drawn nothing", async () => {
    const { media, reload, finish } = await start();
    media.readyState = 1;
    const loading = reload();
    assert.equal(page.made.length, 0);
    assert.equal(media.style.visibility, "hidden", "today's black instead");
    await finish();
    await loading;
    assert.equal(media.style.visibility, "");
  });

  it("is not taken from a video hidden behind a poster", async () => {
    const { media, reload, finish } = await start();
    media.style.visibility = "hidden";
    const loading = reload();
    assert.equal(page.made.length, 0);
    await finish();
    await loading;
  });

  it("is left out when the video cannot be drawn", async () => {
    const { media, reload, finish } = await start();
    page.drawThrows = true;
    const loading = reload();
    assert.equal(page.shown.size, 0);
    assert.ok(freed(page.made[0]));
    assert.equal(media.style.visibility, "hidden", "today's black instead");
    await finish();
    await loading;
  });

  it("is left out for a protected lesson and when switched off", async () => {
    const { engine, finish } = await start();
    const off = { ...lesson(1), streaming: { keepPictureOnReload: false } };
    // The first makes it the lesson on screen, the second is its reload.
    for (const source of [off, off, { ...lesson(1), drm: {} }]) {
      const loading = engine.load(source);
      assert.equal(page.made.length, 0);
      await finish();
      await loading;
    }
    const again = engine.load({ ...lesson(1), drm: {} });
    assert.equal(page.made.length, 0);
    await finish();
    await again;
  });
});
