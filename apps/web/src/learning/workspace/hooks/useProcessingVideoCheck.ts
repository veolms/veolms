import { useEffect } from "react";
import type { VideoPlaybackBootstrap } from "@veolms/contracts";
import {
  getVideoPlaybackBootstrap,
  VideoPlaybackBootstrapError,
} from "../../videoPlaybackBootstrap";

const CHECK_EVERY_MS = 15_000;

export interface UseProcessingVideoCheckArgs {
  /** The open lesson's video is still being prepared. */
  active: boolean;
  courseSlug: string | undefined;
  selectedLesson: number;
  setPlaybackBootstrap: (bootstrap: VideoPlaybackBootstrap) => void;
  setPlaybackBootstrapError: (
    error: VideoPlaybackBootstrapError | null,
  ) => void;
}

/**
 * Asks again for a video still being prepared, so the time left goes down
 * and the video opens by itself once it is ready. The notice stays up
 * meanwhile, unlike after "Check again", which goes back to the loader. Not
 * in a tab out of sight, which asks as soon as it is looked at again.
 */
export function useProcessingVideoCheck({
  active,
  courseSlug,
  selectedLesson,
  setPlaybackBootstrap,
  setPlaybackBootstrapError,
}: UseProcessingVideoCheckArgs) {
  useEffect(() => {
    if (!active || !courseSlug) return undefined;
    let ended = false;
    let asking = false;
    let timer: number | undefined;
    let askedAt = Date.now();

    const schedule = () => {
      window.clearTimeout(timer);
      if (ended || asking || document.hidden) return;
      const wait = Math.max(0, askedAt + CHECK_EVERY_MS - Date.now());
      timer = window.setTimeout(() => void check(), wait);
    };
    const check = async () => {
      asking = true;
      askedAt = Date.now();
      try {
        const bootstrap = await getVideoPlaybackBootstrap({
          courseSlug,
          lessonNumber: selectedLesson,
        });
        if (ended) return;
        setPlaybackBootstrap(bootstrap);
        setPlaybackBootstrapError(null);
      } catch (error) {
        // A dropped connection or a server fault is not news about the
        // video: the notice stays, and the next check may get through.
        if (
          !ended &&
          error instanceof VideoPlaybackBootstrapError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408 &&
          error.status !== 429
        ) {
          setPlaybackBootstrapError(error);
        }
      } finally {
        asking = false;
        schedule();
      }
    };

    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      ended = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [
    active,
    courseSlug,
    selectedLesson,
    setPlaybackBootstrap,
    setPlaybackBootstrapError,
  ]);
}
