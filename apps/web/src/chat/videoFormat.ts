/**
 * Which videos play on every device, and finding out whether this device
 * can show one that may not.
 *
 * Only H.264 (AVC) pictures play everywhere. An iPhone records (and makes
 * its screen recordings) in HEVC/H.265, which most Windows PCs and many
 * Android phones can't decode in the browser: Chrome then plays the sound
 * over a black picture, and a phone stops at the start with a decode error
 * (Anurag's 1290 × 2796 HEVC screen recording, 4 Dec 2026, played only in
 * VLC, which carries its own decoder). So a video in any other format is
 * written again as H.264 before it is sent (mediaQuality.ts, videoEdits.ts),
 * and one already sent that this device can't show says so plainly.
 */
import type { InputAudioTrack, InputVideoTrack } from "mediabunny";

/** The picture formats sent as they are. */
export function playsEverywhere(track: Pick<InputVideoTrack, "codec">) {
  return track.codec === "avc";
}

/** Sound kept as it is beside an H.264 picture; any other becomes AAC. */
export function soundPlaysEverywhere(
  track: Pick<InputAudioTrack, "codec"> | null,
) {
  return !track || track.codec === "aac" || track.codec === "mp3";
}

/** Names a person may know a format by. */
const CODEC_NAMES: Record<string, string> = {
  hevc: "HEVC (H.265)",
  vp8: "VP8",
  vp9: "VP9",
  av1: "AV1",
};

export interface VideoFormatCheck {
  /** False only when this device is known not to show the picture. */
  playable: boolean;
  /** The picture's format as people call it ("HEVC (H.265)"), if found. */
  format: string | null;
}

/**
 * Whether this device can show the picture of the video at `src` (a chat
 * file's address or a `blob:` copy). Only the file's header is read (two
 * or three byte ranges), and only after the player has failed or shown no
 * picture, so a video that plays costs nothing.
 *
 * Asked the way the video element would play it (MediaCapabilities, else
 * canPlayType), not WebCodecs: an older Safari plays HEVC without
 * WebCodecs. Anything that can't be found out counts as playable, so the
 * player's own message stays.
 */
export async function checkVideoFormat(src: string): Promise<VideoFormatCheck> {
  const unknown = { playable: true, format: null };
  try {
    const mb = await import("mediabunny");
    const source = src.startsWith("blob:")
      ? new mb.BlobSource(await (await fetch(src)).blob())
      : new mb.UrlSource(src, {
          // The CDN link carries its own token (and answers any origin);
          // the API's address needs the session cookie.
          requestInit: {
            credentials: new URL(src, location.href).pathname.startsWith("/v1/")
              ? "include"
              : "omit",
          },
          getRetryDelay: () => null,
        });
    const input = new mb.Input({ formats: mb.ALL_FORMATS, source });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) return unknown;
      const codec = track.codec;
      const format = codec ? (CODEC_NAMES[codec] ?? codec.toUpperCase()) : null;
      if (!codec || playsEverywhere(track)) return { playable: true, format };
      const codecs = await track.getCodecParameterString();
      if (!codecs) return { playable: true, format };
      const mimeType = (await input.getMimeType()).split(";")[0] || "video/mp4";
      // HEVC is named "hvc1" or "hev1" (Mediabunny says "hev1" for an
      // iPhone's "hvc1" file), and Safari answers only to "hvc1": either
      // spelling playing is enough.
      const spellings = /^(hvc1|hev1)\./.test(codecs)
        ? [codecs.replace(/^hev1/, "hvc1"), codecs.replace(/^hvc1/, "hev1")]
        : [codecs];
      for (const spelling of spellings) {
        const contentType = `${mimeType}; codecs="${spelling}"`;
        const playable = navigator.mediaCapabilities?.decodingInfo
          ? (
              await navigator.mediaCapabilities.decodingInfo({
                type: "file",
                video: {
                  contentType,
                  width: track.codedWidth,
                  height: track.codedHeight,
                  bitrate: 5_000_000,
                  framerate: 30,
                },
              })
            ).supported
          : document.createElement("video").canPlayType(contentType) !== "";
        if (playable) return { playable: true, format };
      }
      return { playable: false, format };
    } finally {
      input.dispose();
    }
  } catch {
    return unknown;
  }
}
