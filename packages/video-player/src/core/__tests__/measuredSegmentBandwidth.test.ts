/// <reference types="node" />
import assert from "node:assert/strict";
import { it, mock } from "node:test";

import { measuredSegmentBandwidth } from "../measuredSegmentBandwidth";

const piece = (seconds: number, transferSize: number) => ({
  name: "https://x.test/seg-1.m4s",
  encodedBodySize: 250_000,
  transferSize,
  requestStart: 1_000,
  responseEnd: 1_000 + seconds * 1_000,
});

it("does not take pieces the browser had kept for a fast line, where asked", (t) => {
  const kept = [piece(0.002, 0), piece(0.002, 0), piece(0.002, 0)];
  // Asked about at the server and not changed: only its headers came.
  kept.push(piece(0.05, 300), piece(0.05, 300));
  const come = [piece(2, 250_300), piece(2, 250_300)];
  mock.method(performance, "getEntriesByType", () => [...come, ...kept]);
  t.after(() => mock.restoreAll());
  assert.equal(measuredSegmentBandwidth(true), 1_000_000);
  assert.equal(measuredSegmentBandwidth(), 1_000_000_000);
});
