/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PlayerController } from "../../../react/PlayerController";
import { ShakaVideoEngine } from "../ShakaVideoEngine";
import { createFakeShaka, FakeMedia, sleep } from "./fakePlayback";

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
});
