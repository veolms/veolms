/// <reference types="node" />
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { createInitialVideoEngineSnapshot } from "../../core/snapshot";
import type { VideoEngine } from "../../core/VideoEngine";
import { PlayerController } from "../PlayerController";
import type { PlayerHapticEffect } from "../playerHaptics";

function createStubEngine(): VideoEngine {
  const snapshot = createInitialVideoEngineSnapshot();
  return {
    name: "native",
    async attach() {},
    async detach() {},
    async load() {},
    async unload() {},
    async destroy() {},
    async play() {},
    pause() {},
    seek() {},
    setVolume() {},
    setMuted() {},
    setPlaybackRate() {},
    getCapabilities: () => ({
      browserSupported: true,
      adaptiveStreaming: false,
      drm: false,
      nativeHls: false,
      pictureInPicture: false,
    }),
    getSnapshot: () => snapshot,
    getQualities: () => [],
    selectQuality() {},
    enableAutoQuality() {},
    getAudioTracks: () => [],
    selectAudioTrack() {},
    getTextTracks: () => [],
    selectTextTrack() {},
    on: () => () => undefined,
  };
}

describe("PlayerController.haptic", () => {
  let vibrations: number[];

  beforeEach(() => {
    vibrations = [];
    Object.defineProperty(globalThis.navigator, "vibrate", {
      configurable: true,
      value: (ms: number) => {
        vibrations.push(ms);
        return true;
      },
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis.navigator, "vibrate");
  });

  it("vibrates for the given time when the page gave no handler", () => {
    const controller = new PlayerController(createStubEngine());
    controller.haptic("tick", 45);
    assert.deepEqual(vibrations, [45]);
  });

  it("hands the effect and its time to the page's handler instead", () => {
    const controller = new PlayerController(createStubEngine());
    const calls: Array<[PlayerHapticEffect, number]> = [];
    controller.setHapticHandler((effect, fallbackMs) =>
      calls.push([effect, fallbackMs]),
    );
    controller.haptic("drag-start", 20);
    assert.deepEqual(calls, [["drag-start", 20]]);
    assert.deepEqual(vibrations, []);
  });

  it("does not throw when the page's handler throws", (t) => {
    t.mock.method(console, "warn", () => undefined);
    const controller = new PlayerController(createStubEngine());
    controller.setHapticHandler(() => {
      throw new Error("handler failed");
    });
    assert.doesNotThrow(() => controller.haptic("tick", 45));
    assert.deepEqual(vibrations, []);
  });

  it("catches the rejection of an async handler", async (t) => {
    const warn = t.mock.method(console, "warn", () => undefined);
    const controller = new PlayerController(createStubEngine());
    controller.setHapticHandler(async () => {
      throw new Error("handler failed");
    });
    controller.haptic("drag-start", 20);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(warn.mock.callCount(), 1);
    assert.deepEqual(vibrations, []);
  });

  it("vibrates again once the handler is taken away", () => {
    const controller = new PlayerController(createStubEngine());
    const effects: PlayerHapticEffect[] = [];
    controller.setHapticHandler((effect) => effects.push(effect));
    controller.setHapticHandler(null);
    controller.haptic("tick", 25);
    assert.deepEqual(effects, []);
    assert.deepEqual(vibrations, [25]);
  });
});
