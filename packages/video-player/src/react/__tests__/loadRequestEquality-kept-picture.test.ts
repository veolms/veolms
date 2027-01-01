/// <reference types="node" />
import assert from "node:assert/strict";
import { it } from "node:test";

import { areVideoSourcesLoadEquivalent } from "../loadRequestEquality";

it("does not reload a playing video when keeping the picture is turned off", () => {
  const source = { id: "lesson-1", src: "https://x.test/1.mpd?v=1" };
  const on = { ...source, streaming: { bufferingGoal: 60 } };
  const off = {
    ...source,
    streaming: { bufferingGoal: 60, keepPictureOnReload: false },
  };
  assert.equal(areVideoSourcesLoadEquivalent(on, off), true);
  assert.equal(areVideoSourcesLoadEquivalent(off, on), true);
});
