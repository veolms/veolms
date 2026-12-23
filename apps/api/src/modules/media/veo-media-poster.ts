import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ensureFfmpegBinary } from "../../lib/media-tools/binaries.ts";
import type { AppServices } from "../../services/index.ts";
import type { VeoMediaClient } from "../../services/veo-media.ts";
import { posterKeyFor, writeWebpPoster } from "./youtube-import/poster.ts";

/** The shortest Veo Media signs a link for is 60 s. */
const POSTER_LINK_TTL_SECONDS = 300;
const POSTER_FETCH_TIMEOUT_MS = 15_000;
const POSTER_MAX_BYTES = 10 * 1024 * 1024;

let ffmpegLookup: Promise<string | null> | null = null;

/** Concurrent calls share one lookup: it may be downloading ffmpeg. */
async function findFfmpeg(customPath?: string): Promise<string> {
  ffmpegLookup ??= ensureFfmpegBinary(customPath).finally(() => {
    ffmpegLookup = null;
  });
  const ffmpeg = await ffmpegLookup;
  if (!ffmpeg)
    throw new Error("ffmpeg was not found and could not be fetched.");
  return ffmpeg;
}

async function fetchPoster(url: string): Promise<Buffer> {
  // fetch's own error for a malformed address would quote the signed link.
  if (!URL.canParse(url)) throw new Error("Veo Media's poster link is no URL.");
  const response = await fetch(url, {
    signal: AbortSignal.timeout(POSTER_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Veo Media's poster answered ${response.status}.`);
  }
  if (Number(response.headers.get("content-length")) > POSTER_MAX_BYTES) {
    await response.body?.cancel();
    throw new Error("Veo Media's poster is too large.");
  }
  const poster = Buffer.from(await response.arrayBuffer());
  if (poster.length > POSTER_MAX_BYTES) {
    throw new Error("Veo Media's poster is too large.");
  }
  return poster;
}

/**
 * Keeps a Veo Media video's poster where the transcoder puts an upload's
 * thumbnail: Veo Media's own copy is in the video's private folder. Does
 * nothing when it is kept already, or when the video has no poster.
 */
export async function saveVeoMediaPoster({
  veoMedia,
  storage,
  ffmpegPath,
  mediaId,
  videoId,
}: {
  veoMedia: Pick<VeoMediaClient, "playback">;
  storage: Pick<AppServices["storage"], "headObject" | "putObject">;
  /** FFMPEG_PATH, when set. */
  ffmpegPath?: string;
  mediaId: string;
  /** Veo Media's id of the video. */
  videoId: string;
}): Promise<void> {
  const key = posterKeyFor(mediaId);
  if (await storage.headObject(key)) return;
  const { poster } = await veoMedia.playback(videoId, {
    ttl_seconds: POSTER_LINK_TTL_SECONDS,
  });
  if (!poster) return;

  const picture = await fetchPoster(poster);
  const ffmpeg = await findFfmpeg(ffmpegPath);
  const scratchDir = await fs.mkdtemp(
    path.join(os.tmpdir(), "veo-media-poster-"),
  );
  try {
    const source = path.join(scratchDir, "poster.jpg");
    const target = path.join(scratchDir, "poster.webp");
    await fs.writeFile(source, picture);
    await writeWebpPoster(ffmpeg, source, target);
    const webp = await fs.readFile(target);
    await storage.putObject(key, webp, "image/webp", webp.length);
  } finally {
    await fs.rm(scratchDir, { recursive: true, force: true });
  }
}
