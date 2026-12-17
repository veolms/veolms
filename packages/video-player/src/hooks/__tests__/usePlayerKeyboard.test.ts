/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { nextKeyboardVolume } from "../usePlayerKeyboard";

describe("nextKeyboardVolume", () => {
  it("moves in 5% steps", () => {
    assert.equal(nextKeyboardVolume(0.5, -1, null).next, 0.45);
    assert.equal(nextKeyboardVolume(0.5, 1, null).next, 0.55);
    assert.equal(nextKeyboardVolume(0.52, 1, null).next, 0.55);
    assert.equal(nextKeyboardVolume(0, -1, null).next, 0);
    assert.equal(nextKeyboardVolume(1, 1, null).next, 1);
  });

  it("keeps going down when the phone rounds a level back up", () => {
    // 8 of 15 steps is 53%: Down asks for 50%, the phone takes 53% again.
    const first = nextKeyboardVolume(0.53, -1, null);
    assert.equal(first.next, 0.5);
    const second = nextKeyboardVolume(0.53, -1, first.request);
    assert.ok(second.next < 0.5, `asked for ${second.next}`);
    // Its answer (7 of 15, 47%) also lies above what was asked.
    const third = nextKeyboardVolume(0.47, -1, second.request);
    assert.ok(third.next < 0.45, `asked for ${third.next}`);
  });

  it("keeps going up when the phone rounds a level back down", () => {
    const first = nextKeyboardVolume(0.47, 1, null);
    assert.equal(first.next, 0.5);
    const second = nextKeyboardVolume(0.47, 1, first.request);
    assert.ok(second.next > 0.5, `asked for ${second.next}`);
  });

  it("starts from the level shown when it moved on since the last press", () => {
    const first = nextKeyboardVolume(0.53, -1, null);
    // The slider was dragged to 90% meanwhile.
    assert.equal(nextKeyboardVolume(0.9, -1, first.request).next, 0.85);
    // The other way round starts from the level shown, too (53% + 5%,
    // on the nearest step).
    assert.equal(nextKeyboardVolume(0.53, 1, first.request).next, 0.6);
  });

  it("forgets the last press once a run of presses is over", () => {
    const first = nextKeyboardVolume(0.53, -1, null, 1_000);
    assert.equal(first.next, 0.5);
    // Within the run the phone's rounding is stepped past.
    assert.ok(nextKeyboardVolume(0.53, -1, first.request, 1_300).next < 0.5);
    // Long after (a hardware key may have set 53% meanwhile), the press
    // starts from the level shown.
    assert.equal(nextKeyboardVolume(0.53, -1, first.request, 5_000).next, 0.5);
  });

  it("forgets the last press when the volume was changed another way since", () => {
    // Down from 90% asks for 85% (the person's change number 1)...
    const first = nextKeyboardVolume(0.9, -1, null, 1_000, 0);
    const pressed = { ...first.request, changes: 1 };
    // ...and the slider takes it back to 90% (change number 2) at once.
    assert.equal(nextKeyboardVolume(0.9, -1, pressed, 1_200, 2).next, 0.85);
    // With no other change, the phone's rounding is still stepped past.
    assert.ok(nextKeyboardVolume(0.9, -1, pressed, 1_200, 1).next < 0.85);
  });
});
