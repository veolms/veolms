/**
 * What this device is known to keep up with, for whatever settles the quality
 * a lesson starts at: the preload, the CDN warm-up and the pieces kept on the
 * device. They must agree with the player, or what one prepares the other
 * throws away. Only what playback showed counts: a browser that hides its
 * memory and cores is not held lower.
 */

const KEPT_LIMIT_KEY = "veolms.autoQualityLimit";

export interface KeptAutoLimit {
  codec: string;
  height: number;
  /** The speed it was lowered at. */
  rate: number;
}

/**
 * Keeps Auto's lowered limit for this browser session, so the next lesson
 * and a reloaded page do not strain the computer down to it again. For one
 * codec: what is too much in AV1 may play well in H.264. Null forgets it.
 */
export function keepAutoLimit(limit: KeptAutoLimit | null): void {
  try {
    if (limit === null) globalThis.sessionStorage?.removeItem(KEPT_LIMIT_KEY);
    else {
      globalThis.sessionStorage?.setItem(KEPT_LIMIT_KEY, JSON.stringify(limit));
    }
  } catch {
    // Storage is blocked or full: kept for this lesson only.
  }
}

/** The limit kept in this browser session, if any. */
export function keptAutoLimit(): KeptAutoLimit | null {
  try {
    const kept = JSON.parse(
      globalThis.sessionStorage?.getItem(KEPT_LIMIT_KEY) ?? "null",
    ) as Partial<KeptAutoLimit> | null;
    return typeof kept?.codec === "string" &&
      typeof kept.height === "number" &&
      kept.height > 0 &&
      typeof kept.rate === "number" &&
      kept.rate > 0
      ? { codec: kept.codec, height: kept.height, rate: kept.rate }
      : null;
  } catch {
    return null;
  }
}

/**
 * The codec a lesson plays in: the first of the device's `codecs` (best
 * first, `preferredVideoCodecs`) that its manifest names. Null when that is
 * not known: without the text, a lesson may or may not have AV1.
 */
function lessonCodec(
  codecs: readonly string[],
  manifest: string | undefined,
): string | null {
  if (manifest) return codecs.find((codec) => manifest.includes(codec)) ?? null;
  return codecs.length === 1 ? codecs[0]! : null;
}

function limitFor(codec: string | null | undefined): number | null {
  const limit = keptAutoLimit();
  return limit !== null && limit.codec === codec ? limit.height : null;
}

/** The limit Auto was lowered to, where it holds for this lesson, or null. */
export function startAutoLimit(
  codecs: readonly string[],
  manifest?: string,
): number | null {
  return limitFor(lessonCodec(codecs, manifest));
}

/** A quality of a lesson with pieces kept on the device. */
export interface KeptQuality {
  height: number;
  codec: string;
  pieces: number;
}

/** About a minute of 6 s pieces: less is not worth starting at. */
const MIN_KEPT_PIECES = 10;

/**
 * The height to start a lesson at because the device keeps it: the one with
 * the most pieces, in the codec the lesson plays, that Auto's lowered limit
 * allows (`limited`: not with `stepDownReachesScreen` off).
 */
export function keptStartHeight(
  kept: readonly KeptQuality[],
  codecs: readonly string[],
  manifest?: string,
  limited = true,
): number | undefined {
  // Pieces kept in AV1 say as much as the manifest: the lesson has it.
  const plays =
    lessonCodec(codecs, manifest) ??
    codecs.find((codec) => kept.some((quality) => quality.codec === codec));
  const maxHeight = (limited ? limitFor(plays) : null) ?? Infinity;
  return (
    kept
      .filter(
        ({ codec, height, pieces }) =>
          codec === plays && height <= maxHeight && pieces >= MIN_KEPT_PIECES,
      )
      // On a tie, the taller: it is the one ABR stepped up to.
      .sort((a, b) => b.pieces - a.pieces || b.height - a.height)[0]?.height
  );
}
