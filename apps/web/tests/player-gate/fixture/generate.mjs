/**
 * Makes the gate's own lessons with ffmpeg, in two pictures that a
 * screenshot tells apart at a glance: a small test pattern with a running
 * clock moving over a green ground (`out/a`) and over a blue ground
 * (`out/b`), with a beep every second. Each is DASH with H.264 and AV1 at
 * four heights; the green one is also HLS (MPEG-TS, H.264). Output goes to
 * `out/` beside this file (git-ignored). Run: node generate.mjs [seconds]
 *
 * The ground is what the gate looks for: lesson A's picture held over
 * lesson B is green where blue should be (support/png.ts).
 *
 * Only eight seconds of picture are encoded, once per height and codec. The
 * lesson is that stretch repeated by stream copy, so its length costs
 * almost nothing: the pattern's clock starts again every eight seconds. The
 * sound is encoded at full length (cheap), so it has no seams.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const out = path.join(import.meta.dirname, "out");
const FPS = 30;
// Key frames every 2 s: a stretch of 8 s is four of them, and ends on one.
const STRETCH = 8;
const seconds =
  Math.ceil(Number(process.argv[2] ?? 264) / STRETCH) * STRETCH || 264;
// Height, H.264 rate, AV1 rate (kbit/s).
const LADDER = [
  [1080, 2500, 1400],
  [720, 1300, 700],
  [480, 700, 380],
  [360, 400, 220],
];
// Picture name and ground colour. serve.mjs gives lesson 3 the blue one.
const PICTURES = [
  ["a", "0x00c800"],
  ["b", "0x0040ff"],
];
const n = LADDER.length;
const each = (make) => LADDER.map((_, i) => make(i));

function ffmpeg(...args) {
  const run = spawnSync("ffmpeg", ["-v", "error", "-y", ...args.flat(9)], {
    cwd: out,
    stdio: "inherit",
  });
  if (run.status !== 0) throw new Error(`ffmpeg failed (${run.status})`);
}

fs.rmSync(out, { recursive: true, force: true });
for (const folder of ["a/dash", "a/hls", "b/dash", "stretch"]) {
  fs.mkdirSync(path.join(out, folder), { recursive: true });
}

// 1. The stretch, once per picture, height and codec. No B-frames in
//    H.264: a copy that repeats it then needs no reordering at the seams.
//    A flat ground with a small pattern also encodes several times faster
//    than a pattern that fills the frame.
ffmpeg(
  ["-f", "lavfi", "-i", `testsrc2=size=480x270:rate=${FPS}`],
  PICTURES.map(([, colour]) => [
    ["-f", "lavfi", "-i", `color=c=${colour}:size=1920x1080:rate=${FPS}`],
  ]),
  [
    "-filter_complex",
    [
      `[0:v]split=${PICTURES.length}${PICTURES.map(([name]) => `[p${name}]`).join("")}`,
      ...PICTURES.flatMap(([name], input) => [
        `[${input + 1}:v][p${name}]overlay=x='mod(t*180,1440)':y=405:shortest=1,split=${n}${each((i) => `[${name}s${i}]`).join("")}`,
        ...LADDER.map(
          ([height], i) =>
            `[${name}s${i}]scale=-2:${height},split=2[${name}h${i}][${name}a${i}]`,
        ),
      ]),
    ].join(";"),
  ],
  PICTURES.map(([name]) =>
    LADDER.map(([, h264, av1], i) => [
      ["-map", `[${name}h${i}]`, "-t", String(STRETCH), "-pix_fmt", "yuv420p"],
      ["-c:v", "libx264", "-preset", "ultrafast", "-bf", "0"],
      ["-b:v", `${h264}k`, "-g", String(FPS * 2)],
      ["-keyint_min", String(FPS * 2), "-sc_threshold", "0"],
      `stretch/${name}-h264-${i}.mp4`,
      ["-map", `[${name}a${i}]`, "-t", String(STRETCH), "-pix_fmt", "yuv420p"],
      ["-c:v", "libsvtav1", "-preset", "12", "-b:v", `${av1}k`],
      ["-g", String(FPS * 2), `stretch/${name}-av1-${i}.mp4`],
    ]),
  ),
);
// 2. The sound, at full length: 880 Hz for the first tenth of every second.
ffmpeg(
  ["-f", "lavfi", "-i", `sine=frequency=880:sample_rate=48000`],
  ["-af", "volume='lt(mod(t,1),0.1)':eval=frame", "-t", String(seconds)],
  ["-c:a", "aac", "-b:a", "96k", "stretch/sound.m4a"],
);

const repeats = String(seconds / STRETCH - 1);
const repeated = (file) => ["-stream_loop", repeats, "-i", `stretch/${file}`];

// 3. DASH: every stretch repeated, nothing encoded again.
for (const [name] of PICTURES) {
  ffmpeg(
    each((i) => repeated(`${name}-h264-${i}.mp4`)),
    each((i) => repeated(`${name}-av1-${i}.mp4`)),
    ["-i", "stretch/sound.m4a"],
    Array.from({ length: 2 * n + 1 }, (_, i) => ["-map", String(i)]),
    ["-c", "copy", "-t", String(seconds)],
    ["-f", "dash", "-seg_duration", "4", "-use_template", "1"],
    ["-use_timeline", "0"],
    "-adaptation_sets",
    `id=0,streams=${each((i) => i).join(",")} id=1,streams=${each((i) => i + n).join(",")} id=2,streams=${2 * n}`,
    ["-init_seg_name", "init-$RepresentationID$.m4s"],
    ["-media_seg_name", "seg-$RepresentationID$-$Number%05d$.m4s"],
    `${name}/dash/manifest.mpd`,
  );
}

// 4. HLS: the same H.264 and sound as MPEG-TS. The pieces are named .m2t on
//    disk: a ".ts" file in this folder would be taken for TypeScript by the
//    project's type check. serve.mjs hands them out as ".ts".
const master = ["#EXTM3U", "#EXT-X-VERSION:3"];
LADDER.forEach(([height, h264], i) => {
  ffmpeg(
    repeated(`a-h264-${i}.mp4`),
    ["-i", "stretch/sound.m4a", "-c", "copy", "-t", String(seconds)],
    ["-f", "hls", "-hls_time", "4", "-hls_playlist_type", "vod"],
    ["-hls_segment_type", "mpegts"],
    ["-hls_segment_filename", `a/hls/${height}_%05d.m2t`],
    `a/hls/${height}.m3u8`,
  );
  master.push(
    `#EXT-X-STREAM-INF:BANDWIDTH=${h264 * 1200},RESOLUTION=${Math.round((height * 8) / 9) * 2}x${height},CODECS="avc1.640028,mp4a.40.2"`,
    `${height}.m3u8`,
  );
});
fs.rmSync(path.join(out, "stretch"), { recursive: true });
fs.writeFileSync(path.join(out, "a/hls/master.m3u8"), `${master.join("\n")}\n`);
fs.writeFileSync(path.join(out, "lesson.json"), JSON.stringify({ seconds }));
console.log(`Two lessons of ${seconds} s are in ${out}`);
