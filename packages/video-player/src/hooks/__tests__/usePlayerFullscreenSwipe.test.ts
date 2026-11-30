/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { evaluateFullscreenSwipeRelease } from "../usePlayerFullscreenSwipe";

describe("evaluateFullscreenSwipeRelease", () => {
  it("commits an upward swipe when past commit distance", () => {
    assert.equal(
      evaluateFullscreenSwipeRelease({
        cancelled: false,
        elapsedMs: 420,
        fullscreen: false,
        height: 220,
        lastX: 180,
        lastY: 60,
        point: { x: 180, y: 60 },
        startY: 120,
      }),
      true,
    );
  });

  it("commits a fast upward flick even below commit distance", () => {
    assert.equal(
      evaluateFullscreenSwipeRelease({
        cancelled: false,
        elapsedMs: 140,
        fullscreen: false,
        height: 400,
        lastX: 180,
        lastY: 82,
        point: { x: 180, y: 82 },
        startY: 120,
      }),
      true,
    );
  });

  it("commits an upward swipe cancelled at the top status bar after crossing threshold", () => {
    assert.equal(
      evaluateFullscreenSwipeRelease({
        cancelled: true,
        elapsedMs: 180,
        fullscreen: false,
        height: 220,
        lastX: 200,
        lastY: 12,
        point: { x: 200, y: 0 },
        startY: 120,
      }),
      true,
    );
  });

  it("commits a fast flick cancelled into the top bezel even from high in a compact player", () => {
    assert.equal(
      evaluateFullscreenSwipeRelease({
        cancelled: true,
        elapsedMs: 120,
        fullscreen: false,
        height: 210,
        lastX: 190,
        lastY: 18,
        point: { x: 190, y: 12 },
        startY: 50,
      }),
      true,
    );
  });

  it("preserves lastY when a top-edge pointercancel zeros coordinates", () => {
    assert.equal(
      evaluateFullscreenSwipeRelease({
        cancelled: true,
        elapsedMs: 220,
        fullscreen: false,
        height: 220,
        lastX: 195,
        lastY: 15,
        point: { x: 0, y: 0 },
        startY: 110,
      }),
      true,
    );
  });

  it("ignores a premature cancel before commit or bezel flick distance", () => {
    assert.equal(
      evaluateFullscreenSwipeRelease({
        cancelled: true,
        elapsedMs: 120,
        fullscreen: false,
        height: 220,
        lastX: 195,
        lastY: 102,
        point: { x: 195, y: 102 },
        startY: 120,
      }),
      false,
    );
  });

  it("commits a downward swipe to exit fullscreen once past threshold", () => {
    assert.equal(
      evaluateFullscreenSwipeRelease({
        cancelled: false,
        elapsedMs: 260,
        fullscreen: true,
        height: 390,
        lastX: 400,
        lastY: 280,
        point: { x: 400, y: 280 },
        startY: 140,
      }),
      true,
    );
  });
});
