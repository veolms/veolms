/// <reference types="node" />
/**
 * "Try again" on an error card is a wish to play: the video is loaded again,
 * which pauses its element, and then plays. The button is the card's own;
 * the element pauses for a new load, as a real one does.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PlayerErrorNotice } from "../../controls/ErrorOverlay";
import {
  createFakeShaka,
  FakeMedia,
  installFakeElementClasses,
  sleep,
} from "../../engines/shaka/__tests__/fakePlayback";
import { ShakaVideoEngine } from "../../engines/shaka/ShakaVideoEngine";
import type { VideoSource } from "../../core/types";
import { PlayerControllerContext } from "../context";
import { PlayerController } from "../PlayerController";

const lesson = (n: number) => ({
  source: { id: `lesson-${n}`, src: `https://x.test/${n}.mpd`, startTime: 100 },
});

/** An element that is paused until told to play, and by every new load. */
class Media extends FakeMedia {
  /** The browser wants a tap first. */
  refuses = false;
  plays = 0;
  override async play(): Promise<void> {
    this.plays += 1;
    if (this.refuses) throw new DOMException("No tap", "NotAllowedError");
    this.paused = false;
    this.dispatchEvent(new Event("play"));
  }
  override pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
  override load(): void {
    this.pause();
  }
}

/** Presses the card's own button. */
function press(controller: PlayerController, source?: VideoSource): void {
  let card: ReactElement<{ action: { onSelect: () => void } }> | null = null;
  const Card = () => {
    card = PlayerErrorNotice({ source }) as typeof card;
    return null;
  };
  renderToStaticMarkup(
    createElement(
      PlayerControllerContext.Provider,
      { value: controller },
      createElement(Card),
    ),
  );
  card!.props.action.onSelect();
}

describe("Try again on an error card", () => {
  let close = async () => {};
  afterEach(() => close());

  /** Lesson 1, opened by a click or by its address, its key refused. */
  async function refused({ autoPlay = true, duringLoad = false } = {}) {
    installFakeElementClasses();
    Object.assign(document, {
      addEventListener() {},
      removeEventListener() {},
    });
    const shaka = createFakeShaka();
    const runtime = (await shaka.runtimeLoader()()) as unknown as {
      util: { Error: { Category: Record<string, number> } };
    };
    Object.assign(runtime.util.Error.Category, { DRM: 6 });
    let keyComes = false;
    let loadMs = 20;
    const refuse = (player: (typeof shaka.players)[number]) =>
      player.listeners.get("error")?.({
        detail: {
          category: 6,
          severity: 2,
          code: 6007,
          data: [{ code: 1001, data: ["https://x.test/key", 403] }],
        },
      });
    shaka.hooks.load = async (player) => {
      // The browser's own rule: a new source pauses the element.
      player.media?.load();
      if (!keyComes && duringLoad) setTimeout(() => refuse(player), 5);
      await sleep(loadMs);
      if (!keyComes && !duringLoad) setTimeout(() => refuse(player), 30);
    };
    /** Where each load was asked to start. */
    const starts: (number | undefined)[] = [];
    const engine = new ShakaVideoEngine({
      runtimeLoader: shaka.runtimeLoader(),
    });
    const load = engine.load.bind(engine);
    engine.load = (source, options) => {
      starts.push(options?.startTime ?? source.startTime);
      return load(source, options);
    };
    const controller = new PlayerController(engine);
    controller.activate();
    close = () => controller.destroy();
    const media = new Media();
    void controller.attachMedia(media.asVideo());
    await controller.load({ ...lesson(1), autoPlay });
    await sleep(60);
    assert.equal(controller.getSnapshot().media.error?.code, "SHAKA_6007");
    media.plays = 0;
    return {
      controller,
      media,
      starts,
      /** Loads of the lesson so far; each asks for the key anew. */
      loads: () => shaka.log.filter((line) => line.startsWith("load")).length,
      grant(ms = 20) {
        keyComes = true;
        loadMs = ms;
      },
      press: () => press(controller),
    };
  }

  for (const duringLoad of [false, true]) {
    it(`plays the lesson, its key refused ${duringLoad ? "during" : "after"} the load`, async () => {
      const test = await refused({ duringLoad });
      test.grant();
      test.press();
      await sleep(80);
      assert.equal(test.loads(), 2);
      assert.equal(test.controller.getSnapshot().media.error, null);
      assert.equal(test.media.paused, false, "the lesson stands paused");
    });
  }

  it("plays a lesson opened by its address, which waited until then", async () => {
    const test = await refused({ autoPlay: false });
    assert.equal(test.media.paused, true, "it started by itself");
    test.grant();
    test.press();
    await sleep(80);
    assert.equal(test.media.paused, false);
  });

  it("asks anew each time, and shows the card again when refused again", async () => {
    const test = await refused();
    test.press();
    await sleep(100);
    assert.equal(test.loads(), 2);
    assert.equal(test.controller.getSnapshot().media.error?.code, "SHAKA_6007");
  });

  it("keeps the lesson's place, pressed again and again", async () => {
    const test = await refused({ duringLoad: true });
    test.press();
    await sleep(80);
    test.press();
    await sleep(80);
    assert.deepEqual(test.starts, [100, 100, 100]);
  });

  it("keeps the place when the video's length comes in after the failure", async () => {
    const test = await refused({ duringLoad: true });
    // Known before the video was moved to its start.
    Object.assign(test.media, { currentTime: 0, duration: 600 });
    test.media.dispatchEvent(new Event("durationchange"));
    test.press();
    await sleep(80);
    assert.deepEqual(test.starts, [100, 100]);
  });

  it("does not play after a pause pressed while it loads", async () => {
    const test = await refused();
    test.grant(60);
    test.press();
    await sleep(20);
    test.controller.pause();
    await sleep(100);
    assert.equal(test.controller.getSnapshot().media.lifecycle, "ready");
    assert.equal(test.media.plays, 0);
  });

  it("does not play once the lesson was left while it loads", async () => {
    const test = await refused();
    test.grant(60);
    test.press();
    await sleep(20);
    await test.controller.stop();
    await sleep(100);
    assert.equal(test.media.plays, 0);
  });

  it("does not start another lesson opened, not to play, while it loads", async () => {
    const test = await refused();
    test.grant(60);
    test.press();
    await sleep(20);
    await test.controller.load(lesson(2));
    await sleep(100);
    assert.equal(
      test.controller.getSnapshot().media.source?.id,
      lesson(2).source.id,
    );
    assert.equal(test.media.plays, 0);
  });

  it("plays when the lesson was given anew, its settings changed, while it loads", async () => {
    const test = await refused();
    test.grant(60);
    test.press();
    await sleep(20);
    const { source } = lesson(1);
    await test.controller.load({
      source: { ...source, metadata: { title: "Renamed" } },
    });
    await sleep(100);
    assert.equal(test.media.paused, false, "the press was lost");
  });

  it("asks for a lesson the player never took, to be played", async () => {
    installFakeElementClasses();
    Object.assign(document, {
      addEventListener() {},
      removeEventListener() {},
    });
    const controller = new PlayerController(
      new ShakaVideoEngine({
        runtimeLoader: async () => {
          throw new TypeError("Failed to fetch");
        },
      }),
    );
    controller.activate();
    close = () => controller.destroy();
    await assert.rejects(controller.attachMedia(new Media().asVideo()));
    assert.equal(controller.getSnapshot().media.source, null);
    const asked: unknown[] = [];
    controller.load = async (request) => void asked.push(request);
    press(controller, lesson(1).source);
    assert.deepEqual(asked, [{ source: lesson(1).source, autoPlay: true }]);
  });

  it("ends in Tap to play when the browser wants a tap", async () => {
    const test = await refused();
    test.grant();
    test.media.refuses = true;
    test.press();
    await sleep(80);
    const { error, playBlocked } = test.controller.getSnapshot().media;
    assert.deepEqual(
      { error, playBlocked },
      { error: null, playBlocked: true },
    );
  });
});
