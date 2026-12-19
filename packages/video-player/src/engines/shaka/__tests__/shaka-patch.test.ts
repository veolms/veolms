/// <reference types="node" />
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

// The player runs Shaka's minified build with patches/shaka-player@5.2.7.patch
// (16 Dec 2026). A Shaka upgrade drops the patch: re-check both bugs on the
// new version (docs/video-hls-av-sync.md) and patch it again.
const compiled = readFileSync(
  createRequire(import.meta.url).resolve("shaka-player"),
  "utf8",
);

describe("patched Shaka build", () => {
  it("places split muxed TS audio by the segment's own head start", () => {
    assert.ok(compiled.includes("veoV[0].pts/9E4-v"));
  });

  it("re-anchors the next append after a buffer cut ahead of the playhead", () => {
    assert.ok(compiled.includes("d?(b.kd=!0,e=a.g.Zb()"));
  });
});
