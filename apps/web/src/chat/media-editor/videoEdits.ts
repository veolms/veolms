/**
 * Trimming a video and taking its sound off, in the sender's browser
 * (WebCodecs, through Mediabunny, loaded only when needed). Nothing outside
 * the trim is ever in the file that is sent.
 */
import { clipRange, type VideoEdits } from "@veolms/image-editor";

import type { SendQuality } from "../mediaQuality";
import { playsEverywhere } from "../videoFormat";

/** The short side and bitrates of Standard, as mediaQuality.ts has them. */
const STANDARD_EDGE = 720;
const STANDARD_BITRATE = 1_800_000;
const STANDARD_AUDIO = 96_000;
const HD_AUDIO = 160_000;
/** HD of a video that has to become H.264: its short side, its top rate. */
const HD_CONVERT_EDGE = 1080;
const HD_MAX_BITRATE = 5_000_000;

/** What can be done to a video here. */
export interface VideoAbilities {
  trim: boolean;
  mute: boolean;
}

/**
 * A trim has to read and write frames, which this browser may not do for
 * this kind of video (WebCodecs missing, or HEVC without a decoder); taking
 * the sound off only leaves its track out.
 */
export async function videoAbilities(file: Blob): Promise<VideoAbilities> {
  try {
    const mb = await import("mediabunny");
    const input = new mb.Input({
      formats: mb.ALL_FORMATS,
      source: new mb.BlobSource(file),
    });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) return { trim: false, mute: false };
      const trim =
        typeof VideoEncoder !== "undefined" &&
        (await track.canDecode()) &&
        (await mb.canEncodeVideo("avc", { width: 1280, height: 720 }));
      return { trim, mute: true };
    } finally {
      input.dispose();
    }
  } catch {
    return { trim: false, mute: false };
  }
}

export interface EditedVideo {
  file: Blob;
  mimeType: string;
  name: string;
  width: number;
  height: number;
  durationMs: number;
}

/**
 * The video with its edits. Standard makes it 720p as usual; HD keeps its
 * size, and its picture untouched where the cut allows that (only the sound
 * taken off, or a cut that falls on whole frames), else written again at
 * the original's own bitrate. A picture that isn't H.264 is always written
 * again as H.264 (HD at most 1080p).
 */
export async function renderEditedVideo(
  file: Blob,
  name: string,
  edits: VideoEdits,
  quality: SendQuality,
  onProgress: (fraction: number) => void,
): Promise<EditedVideo> {
  const mb = await import("mediabunny");
  const input = new mb.Input({
    formats: mb.ALL_FORMATS,
    source: new mb.BlobSource(file),
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("This video could not be read.");
    const width = track.displayWidth;
    const height = track.displayHeight;
    const seconds = await input.computeDuration();
    const { start, end, length } = clipRange(edits, seconds);
    const shortEdge = Math.min(width, height);
    const trimmed = edits.start !== null || edits.end !== null;
    // Only the sound is taken off a video this browser can't read frames of.
    const writable =
      typeof VideoEncoder !== "undefined" &&
      (await track.canDecode()) &&
      (await mb.canEncodeVideo("avc", { width: 1280, height: 720 }));
    // A picture that isn't H.264 (an iPhone's HEVC) is always written
    // again, in HD too, at most 1080p: most PCs and many phones can't show
    // it (chat/videoFormat.ts).
    const convert = writable && !playsEverywhere(track);
    const edge =
      quality === "standard" ? STANDARD_EDGE : convert ? HD_CONVERT_EDGE : null;
    const shrink = writable && edge !== null && shortEdge > edge;
    const scale = shrink ? edge / shortEdge : 1;
    // A whole number: WebCodecs refuses a fractional bitrate (the copy then
    // failed and the send stopped with "your edits couldn't be applied").
    const ownBitrate =
      seconds > 0 ? Math.round((file.size * 8) / seconds) : 8_000_000;
    const bitrate =
      quality === "standard"
        ? Math.min(STANDARD_BITRATE, Math.max(400_000, ownBitrate))
        : convert
          ? // H.264 needs about a third more than HEVC for the same picture.
            Math.min(
              HD_MAX_BITRATE,
              Math.max(2_500_000, Math.round(ownBitrate * 1.3)),
            )
          : Math.max(1_500_000, Math.round(ownBitrate * 1.1));
    // A 60 fps video written again from another format goes at 30 fps
    // (see mediaQuality.ts prepareVideo).
    const frameRate =
      convert && (await track.computePacketStats(120)).averagePacketRate > 31
        ? 30
        : undefined;
    const audioCodec = (await mb.canEncodeAudio("aac")) ? "aac" : undefined;
    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new mb.BufferTarget(),
    });
    const conversion = await mb.Conversion.init({
      input,
      output,
      ...(trimmed ? { trim: { start, end } } : {}),
      // Copied only when the cut is exact; never a frame outside it.
      copy: { boundaryPolicy: "shrink", boundaryTolerance: 0 },
      video: {
        ...(shrink
          ? width >= height
            ? { height: edge }
            : { width: edge }
          : {}),
        ...(frameRate ? { frameRate } : {}),
        ...(trimmed || convert || (writable && quality === "standard")
          ? { codec: "avc" as const, quality: new mb.Quality({ bitrate }) }
          : {}),
      },
      audio: edits.muted
        ? { discard: true }
        : audioCodec && trimmed
          ? {
              codec: audioCodec,
              quality: new mb.Quality({
                bitrate: quality === "standard" ? STANDARD_AUDIO : HD_AUDIO,
              }),
            }
          : {},
      showWarnings: false,
    });
    if (!conversion.isValid) throw new Error("This video could not be cut.");
    conversion.onProgress = (fraction) => onProgress(fraction);
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer) throw new Error("This video could not be cut.");
    return {
      file: new Blob([buffer], { type: "video/mp4" }),
      mimeType: "video/mp4",
      name: `${name.replace(/\.[^.]+$/, "")}.mp4`,
      width: Math.round(width * scale),
      height: Math.round(height * scale),
      durationMs: Math.round(length * 1000),
    };
  } finally {
    input.dispose();
  }
}
