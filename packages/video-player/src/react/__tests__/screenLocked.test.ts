/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createInitialVideoEngineSnapshot } from "../../core/snapshot";
import type { VideoEngine } from "../../core/VideoEngine";
import { PlayerController } from "../PlayerController";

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

describe("PlayerController.setScreenLocked", () => {
  it("keeps the controls away until the screen is unlocked", () => {
    const controller = new PlayerController(createStubEngine());
    const visible = () => controller.getSnapshot().ui.controlsVisible;
    controller.setControlsVisible(true);
    controller.setSettingsView("main");

    controller.setScreenLocked(true);
    assert.equal(visible(), false);
    assert.equal(controller.getSnapshot().ui.settingsView, "closed");

    controller.setControlsVisible(true);
    assert.equal(visible(), false);
    // A scrub brings the controls with it.
    controller.setScrubbing(true);
    assert.equal(visible(), false);

    controller.setScreenLocked(false);
    assert.equal(visible(), true);
  });
});
