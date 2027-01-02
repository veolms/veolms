/// <reference types="node" />
/**
 * The still before the first picture is for the place the load really starts
 * at: a load with a place of its own goes before the source's, as in the
 * engines.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "../../engines/shaka/__tests__/fakePlayback";
import { ShakaVideoEngine } from "../../engines/shaka/ShakaVideoEngine";
import { PlayerController } from "../../react/PlayerController";
import { START_STILL_AFTER_MS, watchStartStill } from "../startStill";

const source = {
  id: "lesson-1",
  src: "https://x.test/1.mpd",
  startTime: 437,
};

/** A browser that reports frames, and has none yet. */
class Media extends FakeMedia {
  videoWidth = 1280;
  requestVideoFrameCallback = () => 1;
  cancelVideoFrameCallback = () => undefined;
}

describe("the place of a lesson's still", () => {
  let close = async () => {};
  afterEach(() => close());

  async function player() {
    installFakeElementClasses();
    Object.assign(document, {
      addEventListener() {},
      removeEventListener() {},
    });
    const shaka = createFakeShaka();
    let failing = false;
    shaka.hooks.load = async () => {
      if (failing) throw new Error("gone");
      await sleep(START_STILL_AFTER_MS * 2);
    };
    const controller = new PlayerController(
      new ShakaVideoEngine({ runtimeLoader: shaka.runtimeLoader() }),
    );
    controller.activate();
    const media = new Media();
    void controller.attachMedia(media.asVideo());
    const places: number[] = [];
    const end = watchStartStill(
      controller,
      {
        still: async (place) => {
          places.push(place);
          return null;
        },
      },
      () => 20_000_000,
    );
    close = async () => {
      end();
      await controller.destroy();
    };
    return {
      controller,
      media,
      places,
      fail: (on: boolean) => (failing = on),
    };
  }

  it("is the load's own before the source's", async () => {
    const { controller, places } = await player();
    await controller.load({ source, options: { startTime: 90 } });
    assert.deepEqual(places, [90]);
  });

  it("is the very start when the load says so", async () => {
    const { controller, places } = await player();
    await controller.load({ source, options: { startTime: 0 } });
    assert.deepEqual(places, [0]);
  });

  it("is the source's when the load names none", async () => {
    const { controller, places } = await player();
    await controller.load({ source });
    assert.deepEqual(places, [437]);
  });

  it("is never the place where the lesson before stood frozen", async () => {
    const { controller, media, places, fail } = await player();
    await controller.load({ source: { ...source, id: "lesson-0" } });
    Object.assign(media, { readyState: 4, currentTime: 300, duration: 900 });
    media.paused = false;
    media.dispatchEvent(new Event("playing"));
    media.dispatchEvent(new Event("durationchange"));
    media.dispatchEvent(new Event("timeupdate"));
    assert.equal(controller.startPlace(), 300);
    for (let waited = 0; waited < 3_000; waited += 50) {
      if (controller.getSnapshot().media.frozen) break;
      await sleep(50);
    }
    assert.equal(controller.getSnapshot().media.frozen, true);
    places.length = 0;
    fail(true);
    await controller.load({ source }).catch(() => undefined);
    // "Try again" starts there too.
    assert.equal(controller.startPlace(), 437);
  });

  it("is not asked for when a lesson that failed is loaded again", async () => {
    const { controller, places, fail } = await player();
    fail(true);
    await controller.load({ source }).catch(() => undefined);
    assert.ok(controller.getSnapshot().media.error);
    fail(false);
    await controller.reload();
    assert.deepEqual(places, []);
  });
});
