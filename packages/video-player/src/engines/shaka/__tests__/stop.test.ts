/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  abandonEarlyShakaPreloadSession,
  startEarlyShakaPreload,
} from "../shaka-early-preload";
import { PlayerController } from "../../../react/PlayerController";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "./fakePlayback";

const lesson = (n: number) => ({
  source: { id: `lesson-${n}`, src: `https://x.test/${n}.mpd` },
});

/** "loaded", or "pending" when the load is still waiting after a while. */
const outcome = (load: Promise<void>) =>
  Promise.race([load.then(() => "loaded"), sleep(500).then(() => "pending")]);

describe("PlayerController.stop with the Shaka engine", () => {
  it("leaves an attach still on its way alone, so later loads run", async () => {
    const shaka = createFakeShaka();
    const controller = new PlayerController(
      new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader(50) }),
    );
    const attach = controller.attachMedia(new FakeMedia().asVideo());
    void controller.load(lesson(1));
    await sleep(10);
    void controller.stop();
    const load = controller.load(lesson(9));

    await attach;
    assert.equal(await outcome(load), "loaded");
    assert.ok(shaka.log.some((line) => line.endsWith(lesson(9).source.src)));
    await controller.destroy();
  });

  it("runs overlapping stops in turn, so the next video keeps its stream", async () => {
    const shaka = createFakeShaka();
    const controller = new PlayerController(
      new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
    );
    const media = new FakeMedia();
    await controller.attachMedia(media.asVideo());
    shaka.timing.destroyMs = 60;

    void controller.stop();
    await sleep(20);
    void controller.stop();
    const load = controller.load(lesson(9));

    assert.equal(await outcome(load), "loaded");
    await sleep(100);
    assert.notEqual(media.src, "", "the element was emptied after the load");
    shaka.timing.destroyMs = 0;
    await controller.destroy();
  });

  it("a lesson left while its preload is taking over stays left", async () => {
    const shaka = createFakeShaka();
    const controller = new PlayerController(
      new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
    );
    const media = new FakeMedia();
    await controller.attachMedia(media.asVideo());
    const preloaded = shaka.preload(lesson(9).source);
    shaka.timing.destroyMs = 60;

    void controller.load(lesson(9)).catch(() => undefined);
    await sleep(20);
    void controller.stop();
    const load = controller.load(lesson(10));

    assert.equal(await outcome(load), "loaded");
    await sleep(100);
    assert.notEqual(media.src, "", "the element was emptied after the load");
    assert.ok(preloaded.dead, "the preload's player was left running");
    assert.equal(preloaded.media, null, "it took the element from the new one");
    shaka.timing.destroyMs = 0;
    await controller.destroy();
  });

  it("lets a lesson be prepared again once its player is closed", async () => {
    installFakeElementClasses();
    const shaka = createFakeShaka();
    const prepare = () =>
      startEarlyShakaPreload(lesson(2).source, {
        speculative: true,
        runtimeLoader: shaka.runtimeLoader(),
      });
    const open = async () => {
      const controller = new PlayerController(
        new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
      );
      await controller.attachMedia(new FakeMedia().asVideo());
      await controller.load(lesson(2));
      return controller;
    };

    const first = await open();
    assert.equal(await prepare(), null, "prepared while it was playing");
    // The page swaps its player: the old one must not clear the new one's.
    const second = await open();
    await first.destroy();
    assert.equal(await prepare(), null, "the old player cleared it");
    await second.destroy();
    assert.notEqual(await prepare(), null, "still refused after closing");
    await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
  });

  it("shows a prepared lesson without waiting for the old player to go", async () => {
    installFakeElementClasses();
    const shaka = createFakeShaka();
    const controller = new PlayerController(
      new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
    );
    const first = new FakeMedia();
    const second = new FakeMedia();
    await controller.attachMedia(first.asVideo());
    controller.setStandbyMedia(second.asVideo());
    await controller.load(lesson(1));
    await startEarlyShakaPreload(lesson(9).source, {
      speculative: true,
      runtimeLoader: shaka.runtimeLoader(),
    });
    await sleep(30);
    shaka.timing.destroyMs = 300;

    void controller.stop();
    await sleep(0);
    assert.equal(first.style.visibility, "hidden", "the old picture stayed");
    const started = Date.now();
    const before = shaka.configs.length;
    await controller.load(lesson(9));
    // The prepared segments are dropped by a change of buffering or quality
    // made before the first frame has played.
    const changesBuffering = () =>
      shaka.configs.slice(before).some((config) => "streaming" in config);
    assert.equal(changesBuffering(), false, "configured before playing");
    second.dispatchEvent(new Event("playing"));
    assert.equal(changesBuffering(), true, "the full buffer never came");

    assert.ok(Date.now() - started < 200, "it waited for the teardown");
    await sleep(350);
    assert.equal(first.src, "", "the old element was not emptied");
    assert.equal(first.style.visibility, "");
    shaka.timing.destroyMs = 0;
    await controller.destroy();
  });
});
