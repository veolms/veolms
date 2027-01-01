import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findBinaryOnPath } from "../../../lib/media-tools/binaries.ts";
import { runProcess } from "../../../lib/media-tools/process.ts";
import { clearHlsPackager } from "./clear-hls.packager.ts";

// Box walk over an init or media segment: [type, payloadStart, end] in order.
function boxes(bytes: Buffer, start = 0, end = bytes.length) {
  const containers = new Set(["moov", "trak", "mdia", "edts", "moof", "traf"]);
  const out: Array<[string, number, number]> = [];
  while (start + 8 <= end) {
    const size = bytes.readUInt32BE(start);
    const type = bytes.toString("latin1", start + 4, start + 8);
    out.push([type, start + 8, start + size]);
    if (containers.has(type))
      out.push(...boxes(bytes, start + 8, start + size));
    start += size;
  }
  return out;
}

/** Seconds at which each track's first sample is presented, by handler. */
function firstPresentation(init: Buffer, segment: Buffer) {
  const timescale = new Map<number, number>();
  const kind = new Map<number, string>();
  let track = 0;
  for (const [type, at] of boxes(init)) {
    const v = init[at]!;
    if (type === "tkhd") track = init.readUInt32BE(at + (v ? 20 : 12));
    if (type === "mdhd")
      timescale.set(track, init.readUInt32BE(at + (v ? 20 : 12)));
    if (type === "hdlr")
      kind.set(track, init.toString("latin1", at + 8, at + 12));
  }
  const starts = new Map<string, number>();
  let decode = 0;
  for (const [type, at] of boxes(segment)) {
    const v = segment[at]!;
    const flags = segment.readUIntBE(at + 1, 3);
    if (type === "tfhd") track = segment.readUInt32BE(at + 4);
    if (type === "tfdt")
      decode = v
        ? Number(segment.readBigUInt64BE(at + 4))
        : segment.readUInt32BE(at + 4);
    if (type === "trun" && !starts.has(kind.get(track)!)) {
      let p = at + 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
      p +=
        (flags & 0x100 ? 4 : 0) +
        (flags & 0x200 ? 4 : 0) +
        (flags & 0x400 ? 4 : 0);
      const cts =
        flags & 0x800
          ? v
            ? segment.readInt32BE(p)
            : segment.readUInt32BE(p)
          : 0;
      starts.set(kind.get(track)!, (decode + cts) / timescale.get(track)!);
    }
  }
  return starts;
}

const ffmpeg = await findBinaryOnPath("ffmpeg");

await test(
  "fMP4 HLS keeps sound and picture starts in the timestamps, not in edit lists",
  { skip: ffmpeg ? false : "ffmpeg is not on PATH" },
  async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "clear-hls-"));
    try {
      // Like a YouTube download: muxed MPEG-TS, H.264 with B-frames, AAC 44.1 kHz.
      const hlsDir = path.join(root, "hls");
      await fs.mkdir(path.join(hlsDir, "360"), { recursive: true });
      const made = await runProcess(
        ffmpeg!,
        [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=s=320x180:r=24:d=4",
          "-f",
          "lavfi",
          "-i",
          "sine=f=1000:r=44100:d=4",
          "-c:v",
          "libx264",
          "-bf",
          "3",
          "-g",
          "48",
          "-c:a",
          "aac",
          "-f",
          "hls",
          "-hls_time",
          "2",
          "-hls_playlist_type",
          "vod",
          "-hls_segment_filename",
          path.join(hlsDir, "360", "seg_%03d.ts").split(path.sep).join("/"),
          path.join(hlsDir, "360", "360.m3u8").split(path.sep).join("/"),
        ],
        { timeoutMs: 60_000 },
      );
      assert.equal(made.code, 0, made.stderr);
      await fs.writeFile(
        path.join(hlsDir, "master.m3u8"),
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x180,CODECS="avc1.64000d,mp4a.40.2"\n360/360.m3u8\n',
      );

      const workDir = path.join(root, "out");
      const segment = { file: "", duration: 2 };
      await clearHlsPackager.package({
        mediaId: "test",
        hlsDir,
        ladder: {
          variants: [
            {
              quality: "360",
              height: 180,
              bandwidth: 400_000,
              resolution: "320x180",
              codecs: null,
              segments: [segment, segment],
            },
          ],
          audio: null,
        },
        workDir,
        resolveFfmpeg: async () => ffmpeg!,
        signal: new AbortController().signal,
        onProgress: () => {},
        log: () => {},
      });

      const init = await fs.readFile(path.join(workDir, "360", "init.mp4"));
      const first = await fs.readFile(
        path.join(workDir, "360", "segment_000000.m4s"),
      );
      // Chrome's media source ignores edit lists: none may be written.
      assert.deepEqual(
        boxes(init).filter(([type]) => type === "elst"),
        [],
      );
      // The picture's first frame and the sound after AAC priming (1024
      // samples) start together, so the sound's own start is later than 0.
      const starts = firstPresentation(init, first);
      const audio = starts.get("soun")!;
      const video = starts.get("vide")!;
      assert.ok(audio > 0, `sound starts at ${audio}`);
      assert.ok(
        Math.abs(audio + 1024 / 44100 - video) < 0.002,
        `sound ${audio} s, picture ${video} s`,
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  },
);
