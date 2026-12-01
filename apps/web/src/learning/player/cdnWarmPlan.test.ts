// Run: node --test apps/web/src/learning/player/cdnWarmPlan.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chooseHlsVariant,
  planDashWarm,
  planHlsWarm,
  splitMediaUrl,
} from "./cdnWarmPlan.ts";

const video = (height: number, bandwidth: number) =>
  `<Representation id="h264-${height}" bandwidth="${bandwidth}" height="${height}" codecs="avc1.640029">
<BaseURL>h264/e01/${height}/</BaseURL>
<SegmentTemplate timescale="24000" initialization="init.m4s" media="seg-$Number%05d$.m4s" startNumber="1">
<SegmentTimeline><S t="0" d="144144" r="59" /><S t="8648640" d="99099" /></SegmentTimeline>
</SegmentTemplate></Representation>`;
const audio = (codecs: string, folder: string) =>
  `<AdaptationSet contentType="audio"><Representation id="${folder}" bandwidth="59582" codecs="${codecs}">
<BaseURL>audio/${folder}/e01/</BaseURL>
<SegmentTemplate timescale="48000" initialization="init.m4s" media="seg-$Number%05d$.m4s" startNumber="1">
<SegmentTimeline><S t="0" d="288000" r="60" /></SegmentTimeline></SegmentTemplate></Representation></AdaptationSet>`;
const V2 = `<MPD type="static"><Period id="0" start="PT0S">
<AdaptationSet contentType="video">${video(1080, 682238)}${video(480, 199667)}</AdaptationSet>
${audio("opus", "opus")}${audio("mp4a.40.2", "aac")}</Period></MPD>`;

const base = { startSeconds: 0, windowSeconds: 12, bandwidthEstimate: 650_000 };

test("starts with the quality and audio the player starts with", () => {
  assert.deepEqual(planDashWarm(V2, { ...base, height: 1080 }), [
    "h264/e01/1080/init.m4s",
    "audio/opus/e01/init.m4s",
    "h264/e01/1080/seg-00001.m4s",
    "audio/opus/e01/seg-00001.m4s",
    "h264/e01/1080/seg-00002.m4s",
    "audio/opus/e01/seg-00002.m4s",
  ]);
  // Nothing measured: 1080p does not fit in the first estimate.
  assert.equal(planDashWarm(V2, base)[0], "h264/e01/480/init.m4s");
  const fast = { ...base, bandwidthEstimate: 2_500_000 };
  assert.equal(planDashWarm(V2, fast)[0], "h264/e01/1080/init.m4s");
  assert.equal(
    planDashWarm(V2, { ...fast, maxHeight: 720 })[0],
    "h264/e01/480/init.m4s",
  );
  assert.ok(
    planDashWarm(V2, {
      ...base,
      canPlayAudio: (codecs) => codecs !== "opus",
    }).includes("audio/aac/e01/seg-00001.m4s"),
  );
});

test("starts where the learner left off, and ends with the lesson", () => {
  const files = planDashWarm(V2, { ...base, height: 480, startSeconds: 120 });
  // 6.006 s pieces: 120 s is inside the 20th.
  assert.deepEqual(
    files.filter((file) => file.startsWith("h264")),
    [
      "h264/e01/480/init.m4s",
      "h264/e01/480/seg-00020.m4s",
      "h264/e01/480/seg-00021.m4s",
      "h264/e01/480/seg-00022.m4s",
    ],
  );
  const end = planDashWarm(V2, { ...base, height: 480, startSeconds: 362 });
  assert.equal(
    end.filter((file) => file.includes("h264")).at(-1),
    "h264/e01/480/seg-00061.m4s",
  );
  assert.deepEqual(planDashWarm(V2, { ...base, startSeconds: 9_000 }), []);
});

test("follows a lesson of several periods", () => {
  const period = (id: string, start: number) =>
    `<Period id="${id}" start="PT${start}.000S" duration="PT12.000S"><AdaptationSet contentType="video">
<ContentProtection value="cenc"/><Representation id="0" bandwidth="250982" codecs="avc1.4d401e" height="360">
<SegmentTemplate timescale="90000" presentationTimeOffset="3000" initialization="360/init-${id}.m4s" media="360/seg-${id}-$Number%05d$.m4s" startNumber="1">
<SegmentTimeline><S t="3000" d="540000" r="1"/></SegmentTimeline></SegmentTemplate></Representation></AdaptationSet></Period>`;
  const mpd = `<MPD>${period("p000", 0)}${period("p001", 12)}</MPD>`;
  assert.deepEqual(planDashWarm(mpd, { ...base, startSeconds: 7 }), [
    "360/init-p000.m4s",
    "360/seg-p000-00002.m4s",
    "360/init-p001.m4s",
    "360/seg-p001-00001.m4s",
    "360/seg-p001-00002.m4s",
  ]);
});

test("reads HLS playlists", () => {
  const master = [
    "#EXTM3U",
    "#EXT-X-STREAM-INF:BANDWIDTH=2447615,RESOLUTION=1920x1080",
    "1080p/1080p.m3u8",
    "#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=1,BANDWIDTH=378234,RESOLUTION=640x360",
    "360p/360p.m3u8",
  ].join("\n");
  assert.equal(chooseHlsVariant(master, base), "360p/360p.m3u8");
  assert.equal(
    chooseHlsVariant(master, { ...base, height: 1080 }),
    "1080p/1080p.m3u8",
  );
  const variant = [0, 1, 2, 3]
    .map((n) => `#EXTINF:6.000000,\nsegment_00${n}.ts`)
    .join("\n");
  assert.deepEqual(planHlsWarm(variant, { ...base, startSeconds: 7 }), [
    "segment_001.ts",
    "segment_002.ts",
    "segment_003.ts",
  ]);
  assert.deepEqual(
    planHlsWarm('#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\na.m4s', base),
    ["init.mp4", "a.m4s"],
  );
});

test("names only protected files, and survives nonsense", () => {
  assert.deepEqual(
    splitMediaUrl("https://cdn.test/cdn/protected/transcoded/a/360/init.m4s"),
    {
      base: "https://cdn.test/cdn",
      key: "protected/transcoded/a/360/init.m4s",
    },
  );
  assert.deepEqual(splitMediaUrl("https://cdn.test/transcoded/a/s.ts?t=1"), {
    base: "https://cdn.test",
    key: "transcoded/a/s.ts",
  });
  assert.equal(splitMediaUrl("https://cdn.test/public/a/s.ts"), null);
  assert.equal(splitMediaUrl("blob:x"), null);
  assert.deepEqual(planDashWarm("not xml", base), []);
  assert.equal(chooseHlsVariant("", base), null);
});
