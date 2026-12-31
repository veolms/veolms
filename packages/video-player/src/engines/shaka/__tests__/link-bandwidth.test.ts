/// <reference types="node" />
/**
 * How fast the link is, for the quality limit of a lesson's opening
 * (`start-need.ts`): from the large video segments the browser has just
 * fetched, never from small ones.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  getKnownLinkBandwidth,
  rememberShakaBandwidthEstimate,
  resetShakaBandwidthEstimateForTests,
} from "../shaka-internal";
import { measureLinkBandwidth, recentDownloadsCarry } from "../start-need";

/** A segment of `kb` kilobytes whose body took `bodyMs`, ending at `end`. */
const fetched = (
  kb: number,
  bodyMs: number,
  end: number,
  over: Partial<{
    name: string;
    transferSize: number;
    requestStart: number;
  }> = {},
) => ({
  name: over.name ?? "https://cdn.test/v/h264/e01/1080/seg-00001.m4s?t=abc",
  requestStart: over.requestStart ?? end - bodyMs - 100,
  responseStart: end - bodyMs,
  responseEnd: end,
  encodedBodySize: kb * 1000,
  transferSize: over.transferSize ?? kb * 1000 + 300,
});

describe("measuring the link from the segments just fetched", () => {
  it("is null until a large segment has come from the network", () => {
    assert.equal(measureLinkBandwidth([], 10_000), null);
    // Sound and small pieces say nothing.
    assert.equal(
      measureLinkBandwidth(
        [fetched(76, 300, 2_000), fetched(120, 20, 3_000)],
        10_000,
      ),
      null,
    );
  });

  it("times a large segment from its first byte to its last", () => {
    // 1,500 kB in 6 s: 2 Mbps.
    assert.equal(
      measureLinkBandwidth([fetched(1_500, 6_000, 8_000)], 10_000),
      2_000_000,
    );
  });

  it("takes the fastest of the newest: one that shared the line was timed slow", () => {
    const entries = [
      fetched(700, 5_600, 6_000), // 1 Mbps: sound was fetched alongside
      fetched(700, 2_800, 12_000), // 2 Mbps: alone on the line
      fetched(700, 3_500, 18_000), // 1.6 Mbps
    ];
    assert.equal(measureLinkBandwidth(entries, 20_000), 2_000_000);
  });

  it("is not fooled by a small body that arrived in one burst", () => {
    const entries = [fetched(700, 2_800, 12_000), fetched(76, 2, 13_000)];
    assert.equal(measureLinkBandwidth(entries, 20_000), 2_000_000);
  });

  it("forgets what is older than a minute, and all but the last six", () => {
    assert.equal(
      measureLinkBandwidth([fetched(700, 700, 1_000)], 62_000),
      null,
    );
    const entries = [
      fetched(700, 700, 1_000), // 8 Mbps, seven segments ago
      ...Array.from({ length: 6 }, (_, k) =>
        fetched(700, 2_800, 5_000 + k * 3_000),
      ),
    ];
    assert.equal(measureLinkBandwidth(entries, 25_000), 2_000_000);
  });

  it("leaves out what the network did not carry, or the browser may not time", () => {
    const entries = [
      // From the browser's own cache.
      fetched(700, 5, 3_000, { transferSize: 0 }),
      // Another origin without timing allowed: no request start.
      fetched(700, 5, 4_000, { requestStart: 0 }),
      // Not a media segment.
      fetched(700, 5, 5_000, { name: "https://cdn.test/app/chunk-abc.js" }),
      fetched(700, 2_800, 9_000),
    ];
    assert.equal(measureLinkBandwidth(entries, 10_000), 2_000_000);
  });
});

describe("what the connection is known to carry", () => {
  it("is the link's speed, and the last measurement until it is timed", (t) => {
    let entries: ReturnType<typeof fetched>[] = [];
    t.mock.method(performance, "getEntriesByType", () => entries);
    t.after(resetShakaBandwidthEstimateForTests);
    assert.equal(getKnownLinkBandwidth(), null);
    rememberShakaBandwidthEstimate({
      getStats: () => ({ estimatedBandwidth: 640_000 }),
    } as unknown as Parameters<typeof rememberShakaBandwidthEstimate>[0]);
    assert.equal(getKnownLinkBandwidth(), 640_000);
    entries = [fetched(1_500, 6_000, performance.now() + 10_000)];
    assert.equal(getKnownLinkBandwidth(), 2_000_000);
  });
});

describe("whether the newest downloads carry a picked quality", () => {
  const NEEDED = 1_500_000;
  /** 1,000 kB in half a second: 13 Mbps, the wait included. */
  const fast = (end: number) => fetched(1_000, 500, end);
  const PICTURE = "https://cdn.test/v/h264/e01/1080/seg-00001.m4s?t=abc";
  const SOUND = "https://cdn.test/v/audio/opus/e01/seg-00001.m4s?t=abc";
  const carries = (entries: ReturnType<typeof fetched>[], now: number) =>
    recentDownloadsCarry(entries, now, NEEDED, new Set([PICTURE]));

  it("follows a line that falls: what came before it fell is forgotten", () => {
    const before = [1_000, 2_000, 3_000, 4_000, 5_000, 6_000].map(fast);
    assert.equal(carries(before, 10_000), true);
    // 130 kbps: 100 kB took over 6 s, the next one is still coming.
    assert.equal(
      carries([...before, fetched(100, 6_150, 40_000)], 41_000),
      false,
    );
  });

  it("is no without a download that ended in the last 30 seconds", () => {
    assert.equal(carries([], 10_000), false);
    assert.equal(carries([fast(5_000)], 35_000), true);
    assert.equal(carries([fast(5_000)], 35_001), false);
  });

  it("goes by when a download ended, not by the order they started in", () => {
    // The browser lists them by start: the first took 40 s.
    const entries = [fetched(400, 40_000, 45_000), fetched(400, 100, 6_000)];
    assert.equal(carries(entries, 50_000), false);
  });

  it("counts the small pieces of an AV1 lesson, but nothing of 20 kB or less", () => {
    const small = (kb: number) =>
      [1_000, 2_000, 3_000].map((end) => fetched(kb, 50, end));
    assert.equal(carries(small(60), 5_000), true);
    assert.equal(carries(small(20), 5_000), false);
  });

  it("counts the wait for a piece, and goes by the middle one", () => {
    // 400 kB: 21 Mbps once it comes, 1.4 Mbps with the 2.1 s waited for it.
    const waited = fetched(400, 150, 9_000, { requestStart: 6_750 });
    assert.equal(carries([waited], 10_000), false);
    assert.equal(carries([fast(4_000), fast(5_000), waited], 10_000), true);
    assert.equal(carries([fast(4_000), waited, waited], 10_000), false);
  });

  it("goes by the picture's pieces: sound is mostly waiting", () => {
    // 200 Mbps with half a second of waiting for each: sound at 1 Mbps.
    const sound = (end: number) =>
      fetched(72, 3, end, { name: SOUND, requestStart: end - 503 });
    const picture = (end: number) =>
      fetched(2_250, 90, end, { requestStart: end - 590 });
    const mixed = [
      sound(1_000),
      picture(1_100),
      sound(2_000),
      sound(3_000),
      picture(3_100),
      sound(4_000),
    ];
    assert.equal(carries(mixed, 5_000), true);
    assert.equal(carries([sound(1_000)], 5_000), false);
  });

  it("leaves out what the network did not carry", () => {
    assert.equal(
      carries([fetched(1_000, 5, 3_000, { transferSize: 0 })], 5_000),
      false,
    );
  });
});
