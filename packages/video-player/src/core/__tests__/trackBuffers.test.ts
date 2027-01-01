/// <reference types="node" />
/** A stuck video's report says which track ran out, and what each had. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readTrackBuffers } from "../trackBuffers";

const range = (start: number, end: number) => ({ start, end });

describe("what each track has loaded", () => {
  it("names the track that ran out", () => {
    const short = [range(0, 60.2)];
    const long = [range(0, 90)];
    const at = (audio: typeof short, video: typeof short) =>
      readTrackBuffers(audio, video, 60).dryTrack;
    assert.equal(at(short, long), "audio");
    assert.equal(at(long, short), "video");
    assert.equal(at(short, short), "both");
    assert.equal(at(long, long), undefined);
  });

  it("sees a hole at the playhead, whatever is loaded past it", () => {
    const report = readTrackBuffers(
      [range(0, 90)],
      [range(0, 59.9), range(64.004, 90)],
      60,
    );
    assert.equal(report.dryTrack, "video");
    assert.deepEqual(report.videoRanges, [
      [0, 59.9],
      [64, 90],
    ]);
  });

  it("names none where a track has nothing to compare, and still tells both", () => {
    assert.deepEqual(readTrackBuffers([range(0, 5)], [], 20), {
      audioRanges: [[0, 5]],
      videoRanges: [],
    });
  });

  it("tells at most five ranges, the nearest, in their order", () => {
    const many = Array.from({ length: 9 }, (_, n) => range(n * 10, n * 10 + 4));
    assert.deepEqual(
      readTrackBuffers(many, many, 52).audioRanges.map(([start]) => start),
      [30, 40, 50, 60, 70],
    );
  });
});
