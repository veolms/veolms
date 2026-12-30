/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getPlayerZoomRest } from "../playerZoomMath";

// The picture fills the player at 1.24x.
const FILL = 1.24;

describe("getPlayerZoomRest", () => {
  it("fills the player on any pinch out from below the fill zoom", () => {
    assert.equal(getPlayerZoomRest(1, 1.05, FILL), "fill");
    assert.equal(getPlayerZoomRest(1, 3, FILL), "fill");
  });

  it("goes back to the original size on a pinch in below the fill zoom", () => {
    assert.equal(getPlayerZoomRest(FILL, 1.11, FILL), "original");
    assert.equal(getPlayerZoomRest(3, 1, FILL), "original");
  });

  it("stays where it is past the fill zoom", () => {
    assert.equal(getPlayerZoomRest(FILL, 2, FILL), null);
    assert.equal(getPlayerZoomRest(3, 2, FILL), null);
  });

  it("never rests between the two, however little the fingers moved", () => {
    assert.equal(getPlayerZoomRest(1, 1.015, FILL), "original");
    assert.equal(getPlayerZoomRest(1.15, 1.16, FILL), "original");
  });

  it("goes back to the original size where filling is only a little over it", () => {
    for (const fill of [1.03, 1.05]) {
      assert.equal(getPlayerZoomRest(fill, 1, fill), "original");
      assert.equal(getPlayerZoomRest(2, 1, fill), "original");
      assert.equal(getPlayerZoomRest(1, fill, fill), "fill");
    }
    assert.equal(getPlayerZoomRest(2, 1.02, 1.05), "original");
  });

  it("has one resting size when the video already fills the player", () => {
    assert.equal(getPlayerZoomRest(1, 1.005, 1), "original");
    assert.equal(getPlayerZoomRest(1, 1.5, 1), null);
  });
});
