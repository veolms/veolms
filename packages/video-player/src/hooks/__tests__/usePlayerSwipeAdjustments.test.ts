import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeSwipeAdjustmentValue,
  resolveSwipeAdjustmentZone,
  SWIPE_EDGE_ZONE_MAX_PX,
  SWIPE_EDGE_ZONE_RATIO,
} from "../usePlayerSwipeAdjustments";
import {
  MAX_PLAYER_BRIGHTNESS,
  MIN_PLAYER_BRIGHTNESS,
} from "../../react/playerState";

describe("resolveSwipeAdjustmentZone", () => {
  const rect = { left: 100, width: 1000 };

  it("gives a thumb's width at each side (at most 88px) to brightness and volume, and leaves the rest neutral", () => {
    assert.equal(SWIPE_EDGE_ZONE_RATIO, 0.3);
    assert.equal(SWIPE_EDGE_ZONE_MAX_PX, 88);
    assert.equal(resolveSwipeAdjustmentZone(100, rect), "brightness");
    assert.equal(resolveSwipeAdjustmentZone(187, rect), "brightness");
    assert.equal(resolveSwipeAdjustmentZone(188, rect), null);
    assert.equal(resolveSwipeAdjustmentZone(400, rect), null);
    assert.equal(resolveSwipeAdjustmentZone(800, rect), null);
    assert.equal(resolveSwipeAdjustmentZone(1012, rect), null);
    assert.equal(resolveSwipeAdjustmentZone(1013, rect), "volume");
    assert.equal(resolveSwipeAdjustmentZone(1100, rect), "volume");
  });

  it("keeps the zones at 30% of a player narrower than the thumb limit allows", () => {
    const narrow = { left: 0, width: 200 };
    assert.equal(resolveSwipeAdjustmentZone(59, narrow), "brightness");
    assert.equal(resolveSwipeAdjustmentZone(60, narrow), null);
    assert.equal(resolveSwipeAdjustmentZone(140, narrow), null);
    assert.equal(resolveSwipeAdjustmentZone(141, narrow), "volume");
  });

  it("returns null for degenerate bounds or non-finite coordinates", () => {
    assert.equal(resolveSwipeAdjustmentZone(50, { left: 0, width: 0 }), null);
    assert.equal(resolveSwipeAdjustmentZone(50, { left: 0, width: -10 }), null);
    assert.equal(resolveSwipeAdjustmentZone(Number.NaN, rect), null);
  });
});

describe("computeSwipeAdjustmentValue", () => {
  it("increases level when dragging upward and clamps at maxValue", () => {
    const up = computeSwipeAdjustmentValue({
      startValue: 0.5,
      deltaY: -100,
      height: 400,
      minValue: 0,
      maxValue: 1,
    });
    assert.ok(up > 0.5 && up < 1);
    assert.equal(up, 0.95);

    const clamped = computeSwipeAdjustmentValue({
      startValue: 0.8,
      deltaY: -400,
      height: 400,
      minValue: 0,
      maxValue: 1,
    });
    assert.equal(clamped, 1);
  });

  it("decreases level when dragging downward and respects brightness/volume floors", () => {
    const brightnessFloor = computeSwipeAdjustmentValue({
      startValue: 0.5,
      deltaY: 500,
      height: 400,
      minValue: MIN_PLAYER_BRIGHTNESS,
      maxValue: MAX_PLAYER_BRIGHTNESS,
    });
    assert.equal(brightnessFloor, MIN_PLAYER_BRIGHTNESS);

    const volumeFloor = computeSwipeAdjustmentValue({
      startValue: 0.4,
      deltaY: 500,
      height: 400,
      minValue: 0,
      maxValue: 1,
    });
    assert.equal(volumeFloor, 0);
  });
});
