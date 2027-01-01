/// <reference types="node" />
/**
 * The browser never opens the media source of an attached element (seen
 * once): Shaka's attach then never ends, and its detach, unload and destroy
 * wait behind it for good. The way out must not wait for them.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import {
  getEarlyShakaPreloadSession,
  setEarlyShakaPreloadSessionForTests,
} from "../shaka-early-preload";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia, sleep } from "./fakePlayback";

const lesson = { source: { id: "lesson-1", src: "https://x.test/1.mpd" } };
/** What became of `work` within `ms`. */
const within = (work: Promise<unknown>, ms: number) =>
  Promise.race([
    work.then(
      () => "done",
      () => "failed",
    ),
    sleep(ms).then(() => "still waiting"),
  ]);

/** An engine whose element was attached and never opened. */
async function stuckEngine() {
  const shaka = createFakeShaka();
  shaka.timing.neverOpens = true;
  const engine = new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() });
  const media = new FakeMedia();
  const attaching = engine.attach(media.asVideo());
  attaching.catch(() => undefined);
  await sleep(30);
  assert.equal(shaka.players[0]?.stuck, true);
  return { shaka, engine, media, attaching };
}

describe("an element whose media source never opens", () => {
  it("is let go of without waiting for its player", async () => {
    const { shaka, engine, media } = await stuckEngine();
    assert.equal(await within(engine.detach(), 2_000), "done");
    assert.equal(media.src, "", "the dead media source stayed on it");

    shaka.timing.neverOpens = false;
    assert.equal(await within(engine.attach(media.asVideo()), 500), "done");
    assert.equal(shaka.players.length, 2, "no new player was made");
    assert.equal(media.src, "blob:2");
    await engine.load(lesson.source);
    assert.ok(shaka.log.includes(`load 2 ${lesson.source.src}`));
    await engine.destroy();
  });

  it("does not keep the engine from being destroyed", async () => {
    const { engine } = await stuckEngine();
    assert.equal(await within(engine.destroy(), 2_000), "done");
  });

  it("an attach that is only under way keeps its player", async () => {
    const shaka = createFakeShaka();
    shaka.timing.attachMs = 100;
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const media = new FakeMedia();
    engine.attach(media.asVideo()).catch(() => undefined);
    await sleep(30);
    await engine.detach();
    await engine.attach(media.asVideo());
    assert.equal(shaka.players.length, 1, "a player thrown away for nothing");
    assert.equal(shaka.players[0]?.dead, false);
    await engine.destroy();
  });

  it("its preload is discarded once, and the new player loads from the address", async () => {
    const shaka = createFakeShaka();
    shaka.preload(lesson.source);
    let discarded = 0;
    const session = getEarlyShakaPreloadSession();
    assert.ok(session);
    session.preloadPromise = Promise.resolve({
      destroy: async () => {
        discarded += 1;
      },
    } as never);
    shaka.timing.neverOpens = true;
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    try {
      const media = new FakeMedia();
      engine.attach(media.asVideo()).catch(() => undefined);
      await sleep(30);
      assert.equal(shaka.players[0]?.stuck, true, "the preload's player");
      assert.equal(await within(engine.detach(), 2_000), "done");

      shaka.timing.neverOpens = false;
      await engine.attach(media.asVideo());
      await engine.load(lesson.source);
      await sleep(20);
      assert.equal(shaka.players.at(-1)?.loaded, lesson.source.src);
      assert.equal(discarded, 1);
    } finally {
      await engine.destroy();
      setEarlyShakaPreloadSessionForTests(null);
    }
  });

  it("closed while it is being let go of, the engine still closes", async () => {
    const { engine } = await stuckEngine();
    engine.detach().catch(() => undefined);
    await sleep(300);
    assert.equal(await within(engine.destroy(), 3_000), "done");
    assert.equal(engine.getSnapshot().lifecycle, "destroyed");
  });

  describe("after a stop", () => {
    /** A stopped engine whose new player never opens the element. */
    const stopped = async () => {
      const shaka = createFakeShaka();
      const engine = new ShakaVideoEngine({
        runtimeLoader: shaka.runtimeLoader(),
      });
      const media = new FakeMedia();
      await engine.attach(media.asVideo());
      await engine.load(lesson.source);
      shaka.timing.neverOpens = true;
      await engine.stop();
      await sleep(30);
      assert.equal(shaka.players.at(-1)?.stuck, true);
      return { shaka, engine, media };
    };

    it("the element can be let go of and taken again", async () => {
      const { shaka, engine, media } = await stopped();
      assert.equal(await within(engine.detach(), 2_500), "done");
      assert.equal(media.src, "");

      shaka.timing.neverOpens = false;
      const playing = engine
        .attach(media.asVideo())
        .then(() => engine.load(lesson.source));
      assert.equal(await within(playing, 1_000), "done");
      assert.equal(shaka.players.at(-1)?.loaded, lesson.source.src);
      assert.equal(media.src, `blob:${shaka.players.at(-1)?.id}`);
      await engine.destroy();
    });

    it("the engine can be closed", async () => {
      const { engine } = await stopped();
      assert.equal(await within(engine.destroy(), 2_500), "done");
      assert.equal(engine.getSnapshot().lifecycle, "destroyed");
    });
  });

  describe("in the player", () => {
    beforeEach(() => mock.timers.enable({ apis: ["setInterval"] }));
    afterEach(() => mock.timers.reset());

    const stuckPlayer = async () => {
      const shaka = createFakeShaka();
      shaka.timing.neverOpens = true;
      const controller = new PlayerController(
        new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
      );
      const media = Object.assign(new FakeMedia(), { isConnected: true });
      void controller.attachMedia(media.asVideo()).catch(() => undefined);
      await sleep(30);
      return { shaka, controller };
    };

    it("Try again plays the lesson", async () => {
      const { shaka, controller } = await stuckPlayer();
      controller.load(lesson).catch(() => undefined);
      await sleep(10);
      for (let second = 0; second < 10; second += 1) mock.timers.tick(1000);
      assert.equal(
        controller.getSnapshot().media.error?.code,
        "MEDIA_ATTACH_TIMEOUT",
      );

      shaka.timing.neverOpens = false;
      assert.equal(await within(controller.load(lesson), 3_000), "done");
      assert.equal(controller.getSnapshot().media.error, null);
      assert.ok(shaka.log.some((line) => line.endsWith(lesson.source.src)));
      assert.equal(await within(controller.destroy(), 500), "done");
    });

    it("can be closed", async () => {
      const { controller } = await stuckPlayer();
      assert.equal(await within(controller.destroy(), 4_000), "done");
    });
  });
});
