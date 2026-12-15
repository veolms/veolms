import { toFfmpegPath } from "@veolms/media-tools";

/**
 * Single-frame captures (the video poster, chapter frames): pure FFmpeg
 * arguments, kept apart so they are unit-tested.
 */

/** The poster's widest size. */
export const POSTER_MAX_WIDTH = 1280;
/** Chapter frames are this wide, as the MediaConvert capture makes them. */
export const CHAPTER_FRAME_MAX_WIDTH = 480;

/**
 * Square pixels first, then at most `maxWidth` wide. `scale` works on
 * stored pixels: an anamorphic source (HDV 1440x1080 at 4:3 pixels, DVD)
 * would come out squeezed. The first scale stretches the width by the
 * sample aspect ratio (1 when unknown, `sar` 0), even, and `setsar=1`
 * marks the result square, so the second scale keeps the shape.
 */
export function frameScaleFilter(maxWidth: number): string {
  return [
    "scale=w='trunc(iw*if(gt(sar,0),sar,1)/2)*2':h=ih",
    "setsar=1",
    `scale='min(${maxWidth},iw)':-2`,
  ].join(",");
}

/** One frame at `atSeconds` of the input, written as an image file. */
export function frameCaptureArgs(input: {
  atSeconds: number;
  inputPath: string;
  outputPath: string;
  maxWidth: number;
}): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-loglevel",
    "error",
    "-ss",
    Math.max(0, input.atSeconds).toFixed(2),
    "-protocol_whitelist",
    "file,pipe",
    "-i",
    toFfmpegPath(input.inputPath),
    "-frames:v",
    "1",
    "-vf",
    frameScaleFilter(input.maxWidth),
    toFfmpegPath(input.outputPath),
  ];
}

/**
 * Where to take a chapter's frame: its start, or a second before the end
 * when the start is at or past it (FFmpeg writes nothing past the last
 * frame). Chapters are derived with the duration, so this is rare.
 */
export function chapterFrameAt(
  second: number,
  durationSeconds: number,
): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return second;
  return Math.min(second, Math.max(0, durationSeconds - 1));
}
