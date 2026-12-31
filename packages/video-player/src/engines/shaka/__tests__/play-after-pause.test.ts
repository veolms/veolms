/// <reference types="node" />
/**
 * The playback watchdog looks at the video once a second and not at all
 * while it is paused, so a pause shorter than that shows in no gap between
 * its readings. Play itself starts the measuring over, as a seek does.
 */
import assert from "node:assert/strict";
import { it, mock } from "node:test";

import { AutoQualityPressureController } from "../autoQualityAdaptation";
import { ShakaVideoEngine } from "../ShakaVideoEngine";

it("Play starts the slow-picture measuring over, and keeps the quality limit", () => {
  (globalThis as { window?: unknown }).window = Object.assign(
    new EventTarget(),
    { setInterval, clearInterval },
  );
  const transition = mock.method(
    AutoQualityPressureController.prototype,
    "notePlaybackTransition",
  );
  const engine = new ShakaVideoEngine();
  const media = new EventTarget();
  Object.defineProperty(engine, "mediaElement", { value: media });
  const watchdog = engine as unknown as {
    startWatchdog(): void;
    stopWatchdog(): void;
  };

  try {
    watchdog.startWatchdog();
    media.dispatchEvent(new Event("play"));
    assert.equal(transition.mock.callCount(), 1);
    assert.deepEqual(transition.mock.calls[0]?.arguments[1], {
      clearCap: false,
    });
  } finally {
    watchdog.stopWatchdog();
  }
  media.dispatchEvent(new Event("play"));
  assert.equal(transition.mock.callCount(), 1);
});
