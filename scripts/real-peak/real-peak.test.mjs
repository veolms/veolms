import assert from "node:assert/strict";
import { test } from "node:test";
import { peakAndMean, qualities } from "./real-peak.mjs";

test("the peak is the heaviest stretch, and a short last piece alone is none", () => {
  const pieces = [
    { seconds: 2, bytes: 100_000 },
    { seconds: 2, bytes: 300_000 },
    { seconds: 0.4, bytes: 90_000 },
  ];
  // The last piece counts with the one before it: 390 kB in 2.4 s.
  const { peak, mean } = peakAndMean(pieces, 2);
  assert.equal(Math.round(peak), 1_300_000);
  assert.equal(Math.round(mean), 890_909);
});

test("the sound is added, and no number is above today's", () => {
  const list = (name) =>
    `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MAP:URI="i.mp4"\n#EXTINF:2.0,\n${name}1.m4s\n#EXTINF:2.0,\n${name}2.m4s\n`;
  const files = {
    "master.m3u8": `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="sound.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="b",URI="better.m3u8"
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=1,BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="a"
high.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360,AUDIO="a"
low.m3u8
`,
    "sound.m3u8": list("s"),
    "better.m3u8": list("b"),
    "high.m3u8": list("h"),
    "low.m3u8": list("l"),
  };
  const bytes = { s: 25_000, b: 900_000, h: 200_000, l: 200_000 };
  const found = qualities(
    (name) => files[name],
    (name) => bytes[name[0]],
  );
  assert.deepEqual(
    found.map(({ height, today, number }) => [height, today, number]),
    [
      [1080, 5_000_000, 900_000],
      [360, 500_000, 500_000],
    ],
  );
});

test("no number is given where none can be worked out", () => {
  const two = [
    { seconds: 4, bytes: 9 },
    { seconds: 4, bytes: 9 },
  ];
  assert.throws(() => peakAndMean(two, 2), /target duration/u);
  assert.throws(() => peakAndMean(two, Number.NaN), /target duration/u);
  const short = { seconds: 2, bytes: 1 };
  for (const seconds of [Number.NaN, 0]) {
    assert.throws(
      () => peakAndMean([short, { seconds, bytes: 9 }, short], 2),
      /how long/u,
    );
  }
  assert.throws(
    () => peakAndMean([short, ...two, short], 2),
    /longer than the target duration/u,
  );
  assert.throws(
    () =>
      qualities(
        () => "#EXT-X-STREAM-INF:RESOLUTION=640x360\nlow.m3u8\n",
        () => 1,
      ),
    /no BANDWIDTH/u,
  );
});
