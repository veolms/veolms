import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  buildDashManifest,
  parseMediaPlaylist,
  readDashTrack,
  readInitSegment,
  type DashTrack,
} from "./dash.ts";

function box(type: string, ...content: Buffer[]): Buffer {
  const body = Buffer.concat(content);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8, 0);
  header.write(type, 4, "latin1");
  return Buffer.concat([header, body]);
}

/** A one-track init segment with this sample entry. */
function init(entry: Buffer, timescale: number): Buffer {
  const mdhd = Buffer.alloc(24);
  mdhd.writeUInt32BE(timescale, 12);
  const stsd = box("stsd", Buffer.alloc(8), entry);
  return box(
    "moov",
    box("trak", box("mdia", box("mdhd", mdhd), box("minf", box("stbl", stsd)))),
  );
}

function videoEntry(type: string, config: Buffer, w = 1280, h = 720): Buffer {
  const fields = Buffer.alloc(78);
  fields.writeUInt16BE(w, 24);
  fields.writeUInt16BE(h, 26);
  return box(type, fields, config);
}

const audioEntry = (type: string, config: Buffer) =>
  box(type, Buffer.alloc(28), config);

const avc = videoEntry("avc1", box("avcC", Buffer.from([1, 0x64, 0x00, 0x1f])));

/** AAC-LC, 48 kHz, stereo. */
const esds = box(
  "esds",
  Buffer.from([
    0, 0, 0, 0, 0x03, 0x19, 0, 1, 0, 0x04, 0x11, 0x40, 0x15, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0x05, 0x02, 0x11, 0x90,
  ]),
);

test("codec strings come from the init segment", () => {
  assert.deepEqual(readInitSegment(init(avc, 90_000)), {
    kind: "video",
    codecs: "avc1.64001f",
    timescale: 90_000,
    width: 1280,
    height: 720,
  });
  // Main profile, level 3.1, main tier, progressive + frame-only flags.
  const hvcC = Buffer.from([1, 0x01, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93]);
  assert.equal(
    readInitSegment(init(videoEntry("hvc1", box("hvcC", hvcC)), 1000)).codecs,
    "hvc1.1.6.L93.90",
  );
  const av1C = box("av1C", Buffer.from([0x81, 0x05, 0x4c, 0]));
  assert.equal(
    readInitSegment(init(videoEntry("av01", av1C), 1000)).codecs,
    "av01.0.05M.10",
  );
  assert.deepEqual(readInitSegment(init(audioEntry("mp4a", esds), 48_000)), {
    kind: "audio",
    codecs: "mp4a.40.2",
    timescale: 48_000,
    sampleRate: 48_000,
    channels: 2,
  });
  const dOps = box("dOps", Buffer.from([0, 1, 0, 0]));
  const opus = readInitSegment(init(audioEntry("Opus", dOps), 48_000));
  assert.equal(opus.codecs, "opus");
  assert.equal(opus.channels, 1);
});

test("a media playlist gives its init segment and segment lengths", () => {
  assert.deepEqual(
    parseMediaPlaylist(
      '#EXTM3U\n#EXT-X-MAP:URI="init_0.mp4"\n#EXTINF:4.000000,\nsegment_00000.m4s\n#EXTINF:1.5,\nsegment_00001.m4s\n#EXT-X-ENDLIST\n',
    ),
    {
      map: "init_0.mp4",
      segments: [
        { uri: "segment_00000.m4s", duration: 4 },
        { uri: "segment_00001.m4s", duration: 1.5 },
      ],
    },
  );
});

async function withTrack(
  playlist: string,
  files: Record<string, Buffer>,
  run: (root: string) => Promise<void>,
) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "dash-test-"));
  try {
    await fsp.mkdir(path.join(root, "720p"));
    await fsp.writeFile(path.join(root, "720p", "index.m3u8"), playlist);
    for (const [name, data] of Object.entries(files)) {
      await fsp.writeFile(path.join(root, "720p", name), data);
    }
    await run(root);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
}

test("a track points at the run's own files", async () => {
  await withTrack(
    '#EXTM3U\n#EXT-X-MAP:URI="init_1.mp4"\n#EXTINF:4,\nsegment_00000.m4s\n#EXTINF:4,\nsegment_00001.m4s\n#EXTINF:0.04,\nsegment_00002.m4s\n',
    {
      "init_1.mp4": init(avc, 90_000),
      "segment_00000.m4s": Buffer.alloc(4000),
      "segment_00001.m4s": Buffer.alloc(8000),
      // Too short to count towards the peak.
      "segment_00002.m4s": Buffer.alloc(2000),
    },
    async (root) => {
      const track = await readDashTrack({
        root,
        folder: "720p",
        playlist: "index.m3u8",
        frameRate: 29.97,
      });
      assert.equal(track?.initialization, "720p/init_1.mp4");
      assert.equal(track?.media, "720p/segment_$Number%05d$.m4s");
      assert.equal(track?.startNumber, 0);
      assert.equal(track?.bandwidth, 16_000);
      assert.match(buildDashManifest([track!]), /frameRate="30000\/1001"/);
    },
  );
});

test("MPEG-TS output has no track, so no MPD", async () => {
  await withTrack(
    "#EXTM3U\n#EXTINF:4,\nsegment_00000.ts\n",
    {},
    async (root) => {
      assert.equal(
        await readDashTrack({
          root,
          folder: "720p",
          playlist: "index.m3u8",
        }),
        null,
      );
    },
  );
});

const track = (id: string, extra: Partial<DashTrack>): DashTrack => ({
  id,
  kind: "audio",
  codecs: "mp4a.40.2",
  timescale: 48_000,
  initialization: `${id}/init_0.mp4`,
  media: `${id}/segment_$Number%05d$.m4s`,
  startNumber: 0,
  durations: [4, 4, 4, 1.25],
  bandwidth: 64_000,
  ...extra,
});

test("the MPD has one video and one audio set, with a timeline", () => {
  const video = (id: string, height: number) =>
    track(id, {
      kind: "video",
      codecs: "avc1.64001f",
      timescale: 90_000,
      height,
      width: (height * 16) / 9,
    });
  const mpd = buildDashManifest([
    video("240p", 240),
    track("audio-64k", {}),
    video("720p", 720),
    // A later first_ready run: the same audio again, and a new bitrate.
    track("audio-64k-r2", {}),
    track("audio-128k-r2", { bandwidth: 128_000 }),
  ]);
  assert.match(mpd, /type="static"/);
  assert.match(mpd, /mediaPresentationDuration="PT13.25S"/);
  assert.equal(mpd.match(/<AdaptationSet/g)?.length, 2);
  assert.deepEqual(
    [...mpd.matchAll(/<Representation id="([^"]+)"/g)].map((m) => m[1]),
    ["720p", "240p", "audio-128k-r2", "audio-64k"],
  );
  assert.ok(mpd.includes('<S t="0" d="360000" r="2"/>'));
  assert.ok(mpd.includes('<S d="112500"/>'));
});

test("segment times do not drift over a long lesson", () => {
  // AAC segments: 188 and 187 frames of 1024 samples, as FFmpeg cuts them.
  const durations = Array.from({ length: 900 }, (_, i) =>
    Number((((i % 4 === 3 ? 187 : 188) * 1024) / 48_000).toFixed(6)),
  );
  const mpd = buildDashManifest([track("audio-64k", { durations })]);
  const ticks = [...mpd.matchAll(/<S (?:t="0" )?d="(\d+)"(?: r="(\d+)")?/g)]
    .map((m) => Number(m[1]) * (Number(m[2] ?? 0) + 1))
    .reduce((sum, value) => sum + value, 0);
  // The playlist states six decimals: well under a millisecond in an hour.
  assert.ok(Math.abs(ticks - (675 * 188 + 225 * 187) * 1024) < 48);
});
