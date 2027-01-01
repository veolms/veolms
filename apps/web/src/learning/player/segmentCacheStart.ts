import {
  AV1_CODEC_PREFIX,
  H264_CODEC_PREFIX,
  preferredVideoCodecs,
} from "@veolms/video-player/codec-choice";
import {
  keptStartHeight,
  type KeptQuality,
} from "@veolms/video-player/start-limit";
import { currentPlayerSwitches } from "./playerSwitches";
import { getLesson, renditionHeight } from "./segmentCacheIndex";

/**
 * The picture height a lesson plays at when the device already keeps it
 * at one (see segmentCache.ts): a reload after ABR stepped up would
 * otherwise start lower, at what it last measured, and fetch from the
 * network what is on the disk; and with the kept segments not counted in
 * its estimate, ABR would wander off the kept rendition. The player holds
 * at this height until a video segment comes from the network
 * (`holdVideoHeight`). Looked up while the playback bootstrap resolves
 * (`prepareCachedStartHeight`), so the player's source, which is built
 * synchronously, can read it (`cachedStartHeight`).
 */

/**
 * The lookup never holds the bootstrap longer than this. The index opens
 * in about 20 ms once warm; a cold open on a slow disk takes longer, and a
 * lookup that misses costs a whole rendition fetched again.
 */
const LOOKUP_LIMIT_MS = 250;

/** What the player's own choice of codec goes by (codec-choice.ts). */
interface LessonAddress {
  manifestUrl: string;
  mediaKey?: string;
  inlinedMasterManifest?: string;
}

/** What is kept of each lesson looked up. */
const lessons = new Map<
  string,
  { kept: KeptQuality[]; codecKey: string; manifest?: string }
>();

/** The lesson folder a manifest sits in, as segment rows name it. */
function lessonKeyOfManifest(manifestUrl: string): string | null {
  try {
    const url = new URL(manifestUrl, globalThis.location?.href);
    const parts = url.pathname.split("/");
    const marker = parts.indexOf("transcoded");
    if (marker < 0 || !parts[marker + 1]) return null;
    return `${url.origin}${parts.slice(0, marker + 2).join("/")}/`;
  } catch {
    return null;
  }
}

/**
 * The qualities kept of a lesson. It can hold H.264 and AV1
 * (`av1/e01/1080` next to `h264/e01/1080`; older lessons are H.264).
 */
async function lookUp(lessonKey: string): Promise<KeptQuality[]> {
  const lesson = await getLesson(lessonKey);
  return Object.entries(lesson?.renditions ?? {}).flatMap(
    ([rendition, pieces]) => {
      const height = renditionHeight(rendition);
      const codec = rendition.startsWith("av1/")
        ? AV1_CODEC_PREFIX
        : H264_CODEC_PREFIX;
      return height === null ? [] : [{ height, codec, pieces }];
    },
  );
}

/**
 * Looks up what the device keeps of a lesson, for the height to start it at;
 * resolves within `LOOKUP_LIMIT_MS` either way.
 */
export async function prepareCachedStartHeight({
  manifestUrl,
  mediaKey,
  inlinedMasterManifest,
}: LessonAddress): Promise<void> {
  const lessonKey = lessonKeyOfManifest(manifestUrl);
  if (!lessonKey || typeof window === "undefined") return;
  const lookup = lookUp(lessonKey)
    .then((kept) => {
      lessons.set(lessonKey, {
        kept,
        codecKey: mediaKey || manifestUrl.split("?")[0]!,
        manifest: inlinedMasterManifest,
      });
    })
    .catch(() => undefined);
  await Promise.race([
    lookup,
    new Promise((resolve) => setTimeout(resolve, LOOKUP_LIMIT_MS)),
  ]);
}

/**
 * The height to start the lesson at `manifestUrl` at, if it was looked up in
 * time. Chosen as it is asked for: Auto's limit and the lesson's codec can
 * change after the lookup.
 */
export function cachedStartHeight(manifestUrl: string): number | undefined {
  const lessonKey = lessonKeyOfManifest(manifestUrl);
  const lesson = lessonKey ? lessons.get(lessonKey) : undefined;
  if (!lesson?.kept.length) return undefined;
  return keptStartHeight(
    lesson.kept,
    preferredVideoCodecs(lesson.codecKey),
    lesson.manifest,
    currentPlayerSwitches().stepDownReachesScreen !== false,
  );
}
