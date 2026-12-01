import { homePageHeroVideoSchema } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import { sql, type Kysely } from "kysely";
import {
  captureBackgroundScope,
  runBackgroundScopes,
  type BackgroundScope,
} from "@veolms/api-core";
import { findVideoAsset } from "./home-hero-video.repository.ts";
import {
  findHomePageSettings,
  isMissingHomePageSettingsTable,
} from "./home-page.repository.ts";

/** How often the chosen video is looked at while it is processed. */
const POLL_INTERVAL_MS = 30_000;
/** A video still processing after this long is left to the next save. */
const WATCH_TIMEOUT_MS = 12 * 60 * 60 * 1000;

export interface HeroVideoReadyWatch {
  /**
   * Follows the hero's chosen upload (and stops following any other) until
   * it is ready, then asks for the home page to be built again: the static
   * page shows the default lesson's picture until then. Null, or another
   * kind of hero video, stops the watch.
   */
  watch(mediaId: string | null): void;
  /** Picks the watch up again from the saved settings (after a restart). */
  resume(): Promise<void>;
  stop(): void;
}

const watches = new WeakMap<Kysely<Database>, HeroVideoReadyWatch>();

/** The watch of this database, shared by the routes and the background jobs. */
export function getHeroVideoReadyWatch(options: {
  database: Kysely<Database>;
  onReady: () => void;
  logger: FastifyBaseLogger;
}): HeroVideoReadyWatch {
  let watch = watches.get(options.database);
  if (!watch) {
    watch = createHeroVideoReadyWatch(options);
    watches.set(options.database, watch);
  }
  return watch;
}

export function createHeroVideoReadyWatch({
  database,
  onReady,
  logger,
  pollIntervalMs = POLL_INTERVAL_MS,
  timeoutMs = WATCH_TIMEOUT_MS,
}: {
  database: Kysely<Database>;
  onReady: () => void;
  logger: FastifyBaseLogger;
  pollIntervalMs?: number;
  timeoutMs?: number;
}): HeroVideoReadyWatch {
  interface Watched {
    scope: BackgroundScope;
    mediaId: string;
    until: number;
    /** It was seen not ready yet, so its becoming ready is a change. */
    wasPending: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  }
  /** Each scope's hero video, by the scope's key. */
  const watching = new Map<string, Watched>();
  const log = { feature: "home-hero-video" };

  const isCurrent = (watched: Watched) =>
    watching.get(watched.scope.key) === watched;

  function stopScope(key: string) {
    const watched = watching.get(key);
    if (watched?.timer) clearTimeout(watched.timer);
    watching.delete(key);
  }

  function stop() {
    for (const key of [...watching.keys()]) stopScope(key);
  }

  function later(watched: Watched, delayMs: number) {
    watched.timer = setTimeout(
      () => void watched.scope.run(() => check(watched)),
      delayMs,
    );
    watched.timer.unref?.();
  }

  async function check(watched: Watched) {
    watched.timer = null;
    let status: string | null;
    try {
      const asset = await findVideoAsset(database, watched.mediaId);
      status = asset?.type === "video" ? asset.status : null;
    } catch (error) {
      logger.warn(
        { ...log, err: error, mediaId: watched.mediaId },
        "Could not read the hero video's status; trying again",
      );
      if (isCurrent(watched)) later(watched, pollIntervalMs);
      return;
    }
    // Another video was chosen meanwhile.
    if (!isCurrent(watched)) return;
    const stopWatched = () => stopScope(watched.scope.key);

    if (status === "ready") {
      stopWatched();
      // Ready when it was chosen: the save that chose it refreshed the page.
      if (watched.wasPending) {
        logger.info(
          { ...log, mediaId: watched.mediaId },
          "The hero video is ready; refreshing the home page",
        );
        onReady();
      }
    } else if (status === null || status === "failed") {
      stopWatched();
    } else if (Date.now() >= watched.until) {
      stopWatched();
      logger.warn(
        { ...log, mediaId: watched.mediaId },
        "The hero video is still not ready; no longer waiting for it",
      );
    } else {
      watched.wasPending = true;
      later(watched, pollIntervalMs);
    }
  }

  function watch(mediaId: string | null) {
    const scope = captureBackgroundScope();
    if (mediaId === null) return stopScope(scope.key);
    if (watching.get(scope.key)?.mediaId === mediaId) return;
    stopScope(scope.key);
    const current: Watched = {
      scope,
      mediaId,
      until: Date.now() + timeoutMs,
      wasPending: false,
      timer: null,
    };
    watching.set(scope.key, current);
    void check(current);
  }

  return {
    watch,

    // A video found ready here is taken as refreshed already: a restart
    // rebuilds nothing on its own.
    async resume() {
      await runBackgroundScopes(
        "home-hero-video",
        async () => {
          let row: Awaited<ReturnType<typeof findHomePageSettings>>;
          try {
            row = await findHomePageSettings(database);
          } catch (error) {
            if (isMissingHomePageSettingsTable(error)) return;
            throw error;
          }
          const heroVideo = homePageHeroVideoSchema.safeParse(
            (row?.settings as { heroVideo?: unknown } | undefined)?.heroVideo,
          );
          if (heroVideo.success && heroVideo.data.source === "upload") {
            watch(heroVideo.data.mediaId);
          }
        },
        { table: "home_page_settings", due: sql`true` },
      );
    },

    stop,
  };
}
