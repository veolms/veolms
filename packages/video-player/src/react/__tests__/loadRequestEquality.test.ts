/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { areVideoSourcesLoadEquivalent } from "../loadRequestEquality";

const source = { id: "lesson-1", src: "https://x.test/1.mpd?v=1" };

describe("areVideoSourcesLoadEquivalent", () => {
  it("does not reload for the manifest copy sent with the same video", () => {
    const inlined = { ...source, inlinedManifest: "<MPD/>" };
    assert.equal(areVideoSourcesLoadEquivalent(inlined, { ...source }), true);
    assert.equal(areVideoSourcesLoadEquivalent({ ...source }, inlined), true);
  });

  it("reloads for a replaced video", () => {
    assert.equal(
      areVideoSourcesLoadEquivalent(source, {
        ...source,
        src: "https://x.test/1.mpd?v=2",
      }),
      false,
    );
  });
});
