/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PictureClock } from "../pictureClock";

describe("the clock of sound and picture", () => {
  it("tells of a picture that stays behind, once", () => {
    const clock = new PictureClock();
    assert.equal(clock.frame(10, 10.2, 0, 1), null);
    assert.equal(clock.frame(11, 11.2, 0, 1), null);
    assert.deepEqual(clock.frame(12, 12.25, 0, 1), {
      from: 12,
      to: 12.25,
      lagMs: 250,
    });
    assert.equal(clock.frame(13, 13.2, 0, 1), null);
    assert.equal(clock.maxLagMs, 200);
  });

  it("does not count one late frame", () => {
    const odd = new PictureClock();
    for (const lag of [0.02, 5, 0.02]) odd.frame(10, 10 + lag, 0, 1);
    assert.equal(odd.maxLagMs, 20);
    const clock = new PictureClock();
    for (const lag of [0.3, 0.3, 0.02, 0.3, 0.3]) {
      assert.equal(clock.frame(10, 10 + lag, 0, 1), null);
    }
  });

  it("does not blame the picture for a page that hears of it late", () => {
    const clock = new PictureClock();
    for (let look = 0; look < 5; look += 1) {
      assert.equal(clock.frame(10, 10.41, 400, 1), null);
    }
    assert.equal(clock.maxLagMs, 10);
  });

  it("measures the lag in real time at a higher speed", () => {
    const clock = new PictureClock();
    clock.frame(10, 10.2, 0, 2);
    clock.frame(11, 11.2, 0, 2);
    assert.equal(clock.maxLagMs, 100);
  });

  it("tells of a playhead that lands somewhere else", () => {
    const clock = new PictureClock();
    assert.equal(clock.playhead(10, 0, 1), null);
    assert.equal(clock.playhead(11, 1_000, 1), null);
    assert.deepEqual(clock.playhead(72, 2_000, 1), {
      from: 11,
      to: 72,
      lagMs: 0,
    });
    assert.deepEqual(clock.playhead(40, 3_000, 1), {
      from: 72,
      to: 40,
      lagMs: 0,
    });
  });

  it("is quiet about a seek, a higher speed and a page looked at rarely", () => {
    const clock = new PictureClock();
    clock.playhead(10, 0, 1);
    clock.interrupt();
    assert.equal(clock.playhead(300, 1_000, 1), null);
    assert.equal(clock.playhead(303, 2_000, 3), null);
    assert.equal(clock.playhead(363, 62_000, 1), null);
  });
});
