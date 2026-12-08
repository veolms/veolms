import type { LessonAudioHls, VideoPlaybackToken } from "@veolms/contracts";

/**
 * Where an audio lesson's HLS (written by the built-in media worker) is
 * played from, or null when the lesson plays its original file: there is
 * no worker output (another dispatch strategy, a job pending or failed, a
 * lesson attached before the worker), or media delivery cannot give it (no
 * CDN, or a protected folder with no way to sign a token).
 *
 * Delivered as a video's HLS is: the CDN address of the master playlist,
 * versioned as stored, with a playback token for a protected folder.
 */
export function resolveAudioHlsDelivery(
  output: { master_playlist_path: string } | null | undefined,
  delivery: {
    getCdnObjectUrl: (key: string) => string | null;
    /** A video's segment token for this manifest (null: public folder). */
    createSegmentToken: (manifestKey: string) => VideoPlaybackToken | null;
  },
): LessonAudioHls | null {
  if (!output?.master_playlist_path) return null;
  const [rawKey = "", query = ""] = output.master_playlist_path.split("?", 2);
  const manifestKey = rawKey.replace(/^\/+|\/+$/g, "");
  if (!/\.m3u8$/iu.test(manifestKey)) return null;
  const version = new URLSearchParams(query).get("v");

  const baseUrl = delivery.getCdnObjectUrl(manifestKey);
  if (!baseUrl) return null;
  let token: VideoPlaybackToken | null;
  try {
    token = delivery.createSegmentToken(manifestKey);
  } catch {
    // Protected delivery is not configured: the original file still plays.
    return null;
  }
  return {
    manifestUrl:
      version !== null
        ? `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}v=${encodeURIComponent(version)}`
        : baseUrl,
    ...(token
      ? { segmentToken: token.token, segmentTokenExpiresAt: token.expiresAt }
      : {}),
  };
}
