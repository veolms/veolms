import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUILTIN_TRANSCODING_PROFILES,
  type AudioProfileSnapshot,
  type TranscodingEncoderSettings,
  type VideoProfileSnapshot,
} from "@veolms/contracts/media-processing";
import {
  buildAudioEncodePlan,
  buildHwaccelTestArgs,
  buildStoryboardArgs,
  encodingHwaccel,
  storyboardFrameSize,
  usesTwoPass,
  buildVideoEncodeArgs,
  buildVideoEncodePlan,
  audioTracksFor,
  keyframeIntervalFor,
  LOUDNORM_FILTER,
  videoEncoderFor,
  type SourceProbe,
} from "./ffmpeg-command.ts";
import { parseFfprobeOutput } from "./probe.ts";
import {
  listMasterPlaylistUris,
  mergeMasterPlaylists,
  parseMasterVariants,
} from "./hls.ts";

const camera = BUILTIN_TRANSCODING_PROFILES.find((p) => p.base === "camera")!;

function snapshot(
  overrides: {
    encoder?: Partial<TranscodingEncoderSettings>;
    extraArgs?: string[];
    ladder?: VideoProfileSnapshot["ladder"];
  } = {},
): VideoProfileSnapshot {
  return {
    kind: "video",
    profileId: camera.id,
    profileName: camera.name,
    ladder: overrides.ladder ?? camera.ladder,
    encoder: { ...camera.encoder, ...overrides.encoder },
    extraArgs: overrides.extraArgs ?? [],
    playableWhen: "all_ready",
  };
}

const probe720: SourceProbe = {
  width: 1280,
  height: 720,
  fps: 30,
  durationSeconds: 60,
  hasVideo: true,
  hasAudio: true,
};

function plan(
  snap: VideoProfileSnapshot,
  probe: SourceProbe = probe720,
  extra: { allowExtraArgs?: boolean; hwaccel?: "none" | "nvenc" } = {},
) {
  return buildVideoEncodePlan({
    snapshot: snap,
    probe,
    inputPath: "/tmp/in/source.mp4",
    outputDir: "/tmp/out",
    ...extra,
  });
}

function valueAfter(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

describe("buildVideoEncodePlan", () => {
  it("never upscales: taller rungs are not_applicable", () => {
    const { renditions, args } = plan(snapshot());
    const byQuality = Object.fromEntries(
      renditions.map((r) => [r.quality, r.status]),
    );
    assert.equal(byQuality["1080p"], "not_applicable");
    assert.equal(byQuality["720p"], "pending");
    assert.equal(byQuality["480p"], "pending");
    assert.equal(byQuality["360p"], "pending");
    assert.equal(byQuality["240p"], "pending");
    assert.equal(
      valueAfter(args, "-var_stream_map"),
      "a:0,agroup:a128,default:yes,name:audio-128k a:1,agroup:a64,default:yes,name:audio-64k v:0,agroup:a128,name:720p v:1,agroup:a128,name:480p v:2,agroup:a128,name:360p v:3,agroup:a64,name:240p",
    );
    const graph = valueAfter(args, "-filter_complex")!;
    assert.match(graph, /split=4/);
    assert.match(graph, /scale=1280:720/);
    assert.doesNotMatch(graph, /scale=1920:1080/);
  });

  it("encodes one rendition at the source height when every rung is taller", () => {
    const { renditions, args } = plan(snapshot(), {
      ...probe720,
      width: 320,
      height: 180,
    });
    const pending = renditions.filter((r) => r.status === "pending");
    assert.equal(pending.length, 1);
    assert.equal(pending[0]!.quality, "240p");
    assert.equal(pending[0]!.height, 180);
    assert.equal(pending[0]!.width, 320);
    assert.equal(
      renditions.filter((r) => r.status === "not_applicable").length,
      4,
    );
    assert.equal(
      valueAfter(args, "-var_stream_map"),
      "a:0,agroup:a64,default:yes,name:audio-64k v:0,agroup:a64,name:240p",
    );
    assert.match(valueAfter(args, "-filter_complex")!, /scale=320:180/);
  });

  it("writes HLS into per-quality folders with a master playlist", () => {
    const { args } = plan(snapshot());
    assert.equal(valueAfter(args, "-f"), "hls");
    assert.equal(valueAfter(args, "-master_pl_name"), "master.m3u8");
    assert.equal(args.at(-1), "/tmp/out/%v/index.m3u8");
    assert.equal(
      valueAfter(args, "-hls_segment_filename"),
      "/tmp/out/%v/segment_%05d.m4s",
    );
    assert.equal(valueAfter(args, "-hls_segment_type"), "fmp4");
    assert.equal(valueAfter(args, "-hls_fmp4_init_filename"), "init.mp4");
    assert.equal(valueAfter(args, "-hls_time"), "2");
    assert.deepEqual(
      args.slice(args.indexOf("-protocol_whitelist"), args.indexOf("-i") + 2),
      ["-protocol_whitelist", "file,pipe", "-i", "/tmp/in/source.mp4"],
    );
    assert.ok(args.indexOf("-protocol_whitelist") < args.indexOf("-i"));
    assert.equal(valueAfter(args, "-progress"), "pipe:1");
  });

  it("uses MPEG-TS segments when asked (H.264 only)", () => {
    const ts = plan(snapshot({ encoder: { segmentFormat: "ts" } })).args;
    assert.equal(valueAfter(ts, "-hls_segment_type"), "mpegts");
    assert.equal(
      valueAfter(ts, "-hls_segment_filename"),
      "/tmp/out/%v/segment_%05d.ts",
    );
    assert.ok(!ts.includes("-hls_fmp4_init_filename"));

    const hevcTs = plan(
      snapshot({ encoder: { segmentFormat: "ts", videoCodec: "hevc" } }),
    ).args;
    assert.equal(valueAfter(hevcTs, "-hls_segment_type"), "fmp4");
  });

  it("aligns keyframes with segments", () => {
    const { args } = plan(
      snapshot({ encoder: { segmentSeconds: 6, keyframeIntervalSeconds: 6 } }),
    );
    assert.equal(
      valueAfter(args, "-force_key_frames"),
      "expr:gte(t,n_forced*6)",
    );
    assert.equal(valueAfter(args, "-g:v:0"), "180");
    assert.equal(valueAfter(args, "-sc_threshold"), "0");
    assert.equal(
      keyframeIntervalFor({ segmentSeconds: 6, keyframeIntervalSeconds: 4 }),
      6,
    );
    assert.equal(
      keyframeIntervalFor({ segmentSeconds: 4, keyframeIntervalSeconds: 2 }),
      2,
    );
    assert.equal(
      keyframeIntervalFor({ segmentSeconds: 2, keyframeIntervalSeconds: 8 }),
      2,
    );
  });

  it("maps codecs to encoders", () => {
    assert.equal(videoEncoderFor("h264", "none"), "libx264");
    assert.equal(videoEncoderFor("h264", "nvenc"), "h264_nvenc");
    assert.equal(videoEncoderFor("h264", "qsv"), "h264_qsv");
    assert.equal(videoEncoderFor("h264", "vaapi"), "h264_vaapi");
    assert.equal(videoEncoderFor("hevc", "none"), "libx265");
    assert.equal(videoEncoderFor("hevc", "nvenc"), "hevc_nvenc");
    assert.equal(videoEncoderFor("av1", "none"), "libsvtav1");

    const hevc = plan(snapshot({ encoder: { videoCodec: "hevc" } })).args;
    assert.equal(valueAfter(hevc, "-c:v"), "libx265");
    assert.equal(valueAfter(hevc, "-tag:v"), "hvc1");
    // x265 has no "film" tune.
    assert.ok(!hevc.includes("-tune"));

    const av1 = plan(snapshot({ encoder: { videoCodec: "av1" } })).args;
    assert.equal(valueAfter(av1, "-c:v"), "libsvtav1");
    assert.equal(valueAfter(av1, "-preset"), "10");
    assert.ok(!av1.includes("-tune"));

    const nvenc = plan(snapshot(), probe720, { hwaccel: "nvenc" }).args;
    assert.equal(valueAfter(nvenc, "-c:v"), "h264_nvenc");
    assert.equal(valueAfter(nvenc, "-preset"), "p3");
    assert.ok(!nvenc.includes("-tune"));
    assert.ok(!nvenc.includes("-crf"));
    assert.equal(valueAfter(nvenc, "-cq"), "23");

    const x264 = plan(snapshot()).args;
    assert.equal(valueAfter(x264, "-c:v"), "libx264");
    assert.equal(valueAfter(x264, "-tune"), "film");
    assert.equal(valueAfter(x264, "-preset"), "veryfast");
  });

  it("applies each rate-control mode", () => {
    const crf = plan(snapshot()).args;
    assert.equal(valueAfter(crf, "-crf"), "23");
    assert.equal(valueAfter(crf, "-maxrate:v:0"), "2760k");
    assert.equal(valueAfter(crf, "-bufsize:v:0"), "4800k");
    assert.ok(!crf.includes("-b:v:0"));

    const vbr = plan(snapshot({ encoder: { rateControl: "vbr" } })).args;
    assert.ok(!vbr.includes("-crf"));
    assert.equal(valueAfter(vbr, "-b:v:0"), "2400k");
    assert.equal(valueAfter(vbr, "-maxrate:v:0"), "2760k");

    const cbr = plan(snapshot({ encoder: { rateControl: "cbr" } })).args;
    assert.equal(valueAfter(cbr, "-b:v:0"), "2400k");
    assert.equal(valueAfter(cbr, "-minrate:v:0"), "2400k");
    assert.equal(valueAfter(cbr, "-maxrate:v:0"), "2400k");
  });

  it("caps the frame rate, sets the pixel format and deinterlaces", () => {
    const fast = plan(snapshot(), { ...probe720, fps: 60 }).args;
    assert.match(valueAfter(fast, "-filter_complex")!, /fps=30,/);
    const same = plan(snapshot()).args;
    assert.doesNotMatch(valueAfter(same, "-filter_complex")!, /fps=/);

    const tenBit = plan(
      snapshot({ encoder: { pixelFormat: "yuv420p10le" } }),
    ).args;
    assert.match(valueAfter(tenBit, "-filter_complex")!, /format=yuv420p10le/);

    const interlaced = plan(snapshot(), { ...probe720, interlaced: true }).args;
    assert.match(valueAfter(interlaced, "-filter_complex")!, /yadif/);
    const off = plan(snapshot({ encoder: { deinterlace: "off" } }), {
      ...probe720,
      interlaced: true,
    }).args;
    assert.doesNotMatch(valueAfter(off, "-filter_complex")!, /yadif/);
  });

  it("normalises loudness only when enabled", () => {
    const on = plan(snapshot()).args;
    assert.ok(valueAfter(on, "-filter_complex")!.includes(LOUDNORM_FILTER));
    const off = plan(snapshot({ encoder: { loudnessNormalize: false } })).args;
    assert.ok(!valueAfter(off, "-filter_complex")!.includes("loudnorm"));
    assert.equal(valueAfter(on, "-c:a"), "aac");
    assert.equal(valueAfter(on, "-b:a:0"), "128k");
    assert.equal(valueAfter(on, "-ac:a:0"), "2");
  });

  it("leaves audio out for a silent source", () => {
    const { args } = plan(snapshot(), { ...probe720, hasAudio: false });
    assert.ok(!args.includes("-c:a"));
    assert.equal(
      valueAfter(args, "-var_stream_map"),
      "v:0,name:720p v:1,name:480p v:2,name:360p v:3,name:240p",
    );
  });

  it("appends extra arguments only when allowed", () => {
    const snap = snapshot({ extraArgs: ["-x264opts", "aq-mode=3"] });
    assert.ok(!plan(snap).args.includes("-x264opts"));
    const allowed = plan(snap, probe720, { allowExtraArgs: true }).args;
    assert.equal(valueAfter(allowed, "-x264opts"), "aq-mode=3");
    assert.ok(allowed.indexOf("-x264opts") < allowed.indexOf("-f"));
  });

  it("passes -threads when set", () => {
    const args = buildVideoEncodePlan({
      snapshot: snapshot(),
      probe: probe720,
      inputPath: "/in.mp4",
      outputDir: "/out",
      threads: 4,
    }).args;
    assert.equal(valueAfter(args, "-threads"), "4");
    assert.ok(!plan(snapshot()).args.includes("-threads"));
  });

  it("builds a run for a chosen subset", () => {
    const { renditions } = plan(snapshot());
    const lowest = renditions.filter((r) => r.status === "pending").at(-1)!;
    const args = buildVideoEncodeArgs({
      snapshot: snapshot(),
      probe: probe720,
      inputPath: "/in.mp4",
      outputDir: "/out",
      renditions: [lowest],
    });
    assert.equal(
      valueAfter(args, "-var_stream_map"),
      "a:0,agroup:a64,default:yes,name:audio-64k v:0,agroup:a64,name:240p",
    );
  });

  it("names a later run's audio apart, so it never writes over the first run's", () => {
    const { renditions } = plan(snapshot());
    const rest = renditions.filter((r) => r.status === "pending").slice(0, -1);
    const args = buildVideoEncodeArgs({
      snapshot: snapshot(),
      probe: probe720,
      inputPath: "/in.mp4",
      outputDir: "/out",
      renditions: rest,
      audioNameSuffix: "-r2",
    });
    assert.equal(
      valueAfter(args, "-var_stream_map"),
      "a:0,agroup:a128r2,default:yes,name:audio-128k-r2 v:0,agroup:a128r2,name:720p v:1,agroup:a128r2,name:480p v:2,agroup:a128r2,name:360p",
    );
    assert.deepEqual(audioTracksFor(rest, "-r2"), [
      { bitrateKbps: 128, name: "audio-128k-r2", group: "a128r2" },
    ]);
  });

  it("writes CMAF: audio once per bitrate, shared by the qualities", () => {
    const { args } = plan(snapshot());
    assert.equal(valueAfter(args, "-hls_segment_options"), "movflags=+cmaf");
    // Camera: 128k for 720p-360p and 64k for 240p, so two audio encodes.
    assert.equal(valueAfter(args, "-b:a:0"), "128k");
    assert.equal(valueAfter(args, "-b:a:1"), "64k");
    assert.ok(!args.includes("-b:a:2"));
    assert.equal(args.filter((arg) => arg.startsWith("[aout")).length, 2);
    assert.match(
      valueAfter(args, "-filter_complex")!,
      /asplit=2\[aout0\]\[aout1\]/,
    );
  });

  it("keeps audio in every quality with MPEG-TS segments, which are not CMAF", () => {
    const { args } = plan(snapshot({ encoder: { segmentFormat: "ts" } }));
    assert.ok(!args.includes("-hls_segment_options"));
    assert.equal(
      valueAfter(args, "-var_stream_map"),
      "v:0,a:0,name:720p v:1,a:1,name:480p v:2,a:2,name:360p v:3,a:3,name:240p",
    );
    assert.equal(valueAfter(args, "-b:a:3"), "64k");
  });
});

describe("buildAudioEncodePlan", () => {
  const audio: AudioProfileSnapshot = {
    kind: "audio",
    bitratesKbps: [64, 128],
    channels: "mono",
    normalize: true,
    segmentSeconds: 6,
  };
  const audioProbe: SourceProbe = {
    width: 0,
    height: 0,
    fps: 0,
    durationSeconds: 30,
    hasVideo: false,
    hasAudio: true,
  };

  it("encodes AAC unless the snapshot asks for Opus", () => {
    const { args } = buildAudioEncodePlan({
      snapshot: audio,
      probe: audioProbe,
      inputPath: "/in.m4a",
      outputDir: "/out",
    });
    assert.equal(valueAfter(args, "-c:a"), "aac");
    assert.ok(!args.includes("libopus"));
  });

  it("encodes Opus at 48 kHz when the snapshot asks for it", () => {
    const { args } = buildAudioEncodePlan({
      snapshot: { ...audio, codec: "opus" },
      probe: audioProbe,
      inputPath: "/in.m4a",
      outputDir: "/out",
    });
    assert.equal(valueAfter(args, "-c:a"), "libopus");
    assert.equal(valueAfter(args, "-ar"), "48000");
    assert.equal(valueAfter(args, "-hls_segment_type"), "fmp4");
  });

  it("writes one audio rendition per bitrate", () => {
    const { args } = buildAudioEncodePlan({
      snapshot: audio,
      probe: audioProbe,
      inputPath: "/in.m4a",
      outputDir: "/out",
    });
    assert.equal(
      valueAfter(args, "-var_stream_map"),
      "a:0,name:128k a:1,name:64k",
    );
    assert.ok(valueAfter(args, "-filter_complex")!.includes(LOUDNORM_FILTER));
    assert.equal(valueAfter(args, "-b:a:0"), "128k");
    assert.equal(valueAfter(args, "-ac:a:1"), "1");
    assert.equal(valueAfter(args, "-hls_time"), "6");
    assert.equal(valueAfter(args, "-hls_segment_type"), "fmp4");
    assert.ok(!args.includes("-c:v"));
  });

  it("maps audio directly without normalisation for one bitrate", () => {
    const { args } = buildAudioEncodePlan({
      snapshot: { ...audio, bitratesKbps: [96], normalize: false },
      probe: audioProbe,
      inputPath: "/in.m4a",
      outputDir: "/out",
    });
    assert.ok(!args.includes("-filter_complex"));
    assert.equal(valueAfter(args, "-map"), "0:a:0");
  });

  it("refuses a source without audio", () => {
    assert.throws(() =>
      buildAudioEncodePlan({
        snapshot: audio,
        probe: { ...audioProbe, hasAudio: false },
        inputPath: "/in",
        outputDir: "/out",
      }),
    );
  });
});

describe("parseFfprobeOutput", () => {
  it("reads size, rate, duration and streams", () => {
    const probe = parseFfprobeOutput({
      streams: [
        {
          codec_type: "video",
          width: 1920,
          height: 1080,
          avg_frame_rate: "30000/1001",
          field_order: "progressive",
        },
        { codec_type: "audio" },
      ],
      format: { duration: "12.5" },
    });
    assert.deepEqual(probe, {
      width: 1920,
      height: 1080,
      fps: 29.97,
      durationSeconds: 12.5,
      hasVideo: true,
      hasAudio: true,
      interlaced: false,
    });
  });

  it("swaps a rotated clip and flags interlacing", () => {
    const probe = parseFfprobeOutput({
      streams: [
        {
          codec_type: "video",
          width: 1920,
          height: 1080,
          avg_frame_rate: "25/1",
          field_order: "tt",
          side_data_list: [{ rotation: -90 }],
        },
      ],
      format: { duration: "1" },
    });
    assert.equal(probe.width, 1080);
    assert.equal(probe.height, 1920);
    assert.equal(probe.interlaced, true);
    assert.equal(probe.hasAudio, false);
  });

  const sized = (stream: Record<string, unknown>) =>
    parseFfprobeOutput({
      streams: [{ codec_type: "video", avg_frame_rate: "25/1", ...stream }],
      format: { duration: "1" },
    });

  it("widens non-square pixels to the displayed size", () => {
    const probe = sized({
      width: 1440,
      height: 1080,
      sample_aspect_ratio: "4:3",
    });
    assert.deepEqual([probe.width, probe.height], [1920, 1080]);
    assert.match(
      valueAfter(plan(snapshot(), probe).args, "-filter_complex")!,
      /scale=1920:1080:flags=bicubic,setsar=1/,
    );
    const narrow = sized({
      width: 720,
      height: 480,
      sample_aspect_ratio: "8:9",
    });
    assert.deepEqual([narrow.width, narrow.height], [640, 480]);
  });

  it("applies the pixel shape to the stored axes of a rotated clip", () => {
    const probe = sized({
      width: 1440,
      height: 1080,
      sample_aspect_ratio: "4:3",
      side_data_list: [{ rotation: 90 }],
    });
    assert.deepEqual([probe.width, probe.height], [1080, 1920]);
  });

  it("treats a missing or unknown pixel shape as square", () => {
    for (const sar of [undefined, "1:1", "0:1", "1:0", "N/A", ""]) {
      const probe = sized({
        width: 1440,
        height: 1080,
        sample_aspect_ratio: sar,
      });
      assert.deepEqual([probe.width, probe.height], [1440, 1080], String(sar));
    }
  });

  it("ignores cover art as video", () => {
    const probe = parseFfprobeOutput({
      streams: [
        { codec_type: "audio" },
        { codec_type: "video", width: 600, height: 600, avg_frame_rate: "0/0" },
      ],
      format: { duration: "200" },
    });
    assert.equal(probe.hasVideo, false);
    assert.equal(probe.hasAudio, true);
  });
});

describe("HLS master helpers", () => {
  const low = `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360\n360p/index.m3u8\n`;
  const high = `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720\n720p/index.m3u8\n\n#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=854x480\n480p/index.m3u8\n`;

  it("lists variant playlists", () => {
    assert.deepEqual(listMasterPlaylistUris(high), [
      "720p/index.m3u8",
      "480p/index.m3u8",
    ]);
  });

  it("merges masters, highest bandwidth first", () => {
    const merged = mergeMasterPlaylists([low, high]);
    assert.deepEqual(
      parseMasterVariants(merged).map((v) => v.uri),
      ["720p/index.m3u8", "480p/index.m3u8", "360p/index.m3u8"],
    );
    assert.ok(merged.startsWith("#EXTM3U\n#EXT-X-VERSION:7\n"));
  });

  it("keeps every run's audio tracks when merging", () => {
    const first = `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_a64",NAME="audio_0",DEFAULT=YES,URI="audio-64k/index.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=426x240,AUDIO="group_a64"\n240p/index.m3u8\n`;
    const second = `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_a128r2",NAME="audio_0",DEFAULT=YES,URI="audio-128k-r2/index.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,AUDIO="group_a128r2"\n720p/index.m3u8\n`;
    const merged = mergeMasterPlaylists([first, second]);
    assert.deepEqual(listMasterPlaylistUris(merged).sort(), [
      "240p/index.m3u8",
      "720p/index.m3u8",
      "audio-128k-r2/index.m3u8",
      "audio-64k/index.m3u8",
    ]);
    // The audio tracks come before the variants that point at them.
    assert.ok(
      merged.indexOf("#EXT-X-MEDIA:") < merged.indexOf("#EXT-X-STREAM-INF:"),
    );
    assert.match(merged, /AUDIO="group_a64"\n240p\/index\.m3u8/);
  });
});

describe("buildHwaccelTestArgs", () => {
  it("test-encodes with the hardware's H.264 encoder and its upload step", () => {
    const vaapi = buildHwaccelTestArgs("vaapi");
    assert.equal(vaapi[vaapi.indexOf("-c:v") + 1], "h264_vaapi");
    assert.ok(vaapi.includes("-init_hw_device"));
    assert.equal(vaapi[vaapi.indexOf("-vf") + 1], "format=nv12,hwupload");
    assert.deepEqual(vaapi.slice(-3), ["-f", "null", "-"]);

    const nvenc = buildHwaccelTestArgs("nvenc");
    assert.equal(nvenc[nvenc.indexOf("-c:v") + 1], "h264_nvenc");
    assert.ok(!nvenc.includes("-init_hw_device"));
  });
});

describe("rate control, two-pass and previews", () => {
  it("gives SVT-AV1 a peak rate only with CRF", () => {
    for (const rateControl of ["vbr", "cbr"] as const) {
      const { args } = plan(
        snapshot({ encoder: { videoCodec: "av1", rateControl } }),
      );
      assert.ok(args.includes("-b:v:0"), rateControl);
      assert.ok(!args.includes("-maxrate:v:0"), rateControl);
      assert.ok(!args.includes("-minrate:v:0"), rateControl);
    }
    const capped = plan(snapshot({ encoder: { videoCodec: "av1" } }));
    assert.ok(capped.args.includes("-maxrate:v:0"));
  });

  it("runs two passes for VBR on the software encoders only", () => {
    const vbr = snapshot({ encoder: { rateControl: "vbr", twoPass: true } });
    assert.equal(usesTwoPass(vbr.encoder, "none"), true);
    assert.equal(usesTwoPass(vbr.encoder, "nvenc"), false);
    assert.equal(
      usesTwoPass({ ...vbr.encoder, rateControl: "cbr" }, "none"),
      false,
    );

    const argsOf = (number: 1 | 2) =>
      buildVideoEncodeArgs({
        snapshot: vbr,
        probe: probe720,
        inputPath: "/tmp/in/source.mp4",
        outputDir: "/tmp/out",
        renditions: plan(vbr).renditions.filter((r) => r.status === "pending"),
        pass: { number, logFile: "/tmp/work/pass-0" },
      });
    const first = argsOf(1);
    assert.equal(valueAfter(first, "-pass"), "1");
    assert.equal(valueAfter(first, "-passlogfile"), "/tmp/work/pass-0");
    // The first pass writes nothing and encodes no audio.
    assert.deepEqual(first.slice(-3), ["-f", "null", "-"]);
    assert.ok(!first.includes("-c:a"));
    const second = argsOf(2);
    assert.equal(valueAfter(second, "-pass"), "2");
    assert.ok(second.includes("-var_stream_map"));
    assert.ok(second.includes("-c:a"));
  });

  it("encodes 10-bit H.264 in software, whatever the hardware", () => {
    const tenBit = snapshot({ encoder: { pixelFormat: "yuv420p10le" } });
    assert.equal(encodingHwaccel(tenBit.encoder, "nvenc"), "none");
    const { args } = plan(tenBit, probe720, { hwaccel: "nvenc" });
    assert.equal(valueAfter(args, "-c:v"), "libx264");
    const hevc = snapshot({
      encoder: { videoCodec: "hevc", pixelFormat: "yuv420p10le" },
    });
    assert.equal(encodingHwaccel(hevc.encoder, "nvenc"), "nvenc");
  });

  it("tiles seek previews into sheets in the source's shape", () => {
    assert.deepEqual(storyboardFrameSize(probe720), { width: 160, height: 90 });
    assert.deepEqual(storyboardFrameSize({ width: 720, height: 1280 }), {
      width: 160,
      height: 284,
    });
    const args = buildStoryboardArgs({
      probe: probe720,
      inputPath: "/tmp/in/source.mp4",
      outputDir: "/tmp/out",
      intervalSeconds: 10,
    });
    assert.equal(
      valueAfter(args, "-vf"),
      "fps=1/10:round=up,scale=160:90,tile=10x10",
    );
  });
});
