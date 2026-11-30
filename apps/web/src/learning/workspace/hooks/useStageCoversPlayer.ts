import { useEffect, useLayoutEffect, type RefObject } from "react";
import { safeResumeVideo } from "../workspaceDom";

/**
 * While the quiz or the notes are in the video's place, the persistent
 * player is hidden (`data-learning-quiz-active` on the page's main surface,
 * see `styles/features/learning.css`) and nothing plays behind them; when
 * the video comes back it resumes if the lesson was set to play on change.
 *
 * Moved out of `useCurriculumModel` unchanged for the quiz, so the notes
 * stage can share it once the lesson is known to open (a locked lesson
 * keeps its player, which shows the lock).
 */
export function useStageCoversPlayer({
  stageCoversPlayer,
  autoPlayOnLessonChange,
  playerWrapRef,
}: {
  stageCoversPlayer: boolean;
  autoPlayOnLessonChange: boolean;
  playerWrapRef: RefObject<HTMLDivElement | null>;
}) {
  useLayoutEffect(() => {
    const main = playerWrapRef.current?.closest<HTMLElement>(".courses-main");
    if (!main) return;
    if (stageCoversPlayer) {
      main.setAttribute("data-learning-quiz-active", "true");
      const video = document.querySelector<HTMLVideoElement>(
        "video:not([data-player-standby])",
      );
      if (video && !video.paused) {
        video.pause();
      }
    } else {
      main.removeAttribute("data-learning-quiz-active");
      if (autoPlayOnLessonChange) {
        const video = document.querySelector<HTMLVideoElement>(
          "video:not([data-player-standby])",
        );
        safeResumeVideo(video);
      }
    }
    return () => {
      main.removeAttribute("data-learning-quiz-active");
    };
  }, [autoPlayOnLessonChange, stageCoversPlayer, playerWrapRef]);

  useEffect(() => {
    if (!stageCoversPlayer) return;

    const pauseAllMedia = () => {
      if (typeof document === "undefined") return;
      const mediaElements =
        document.querySelectorAll<HTMLMediaElement>("video, audio");
      for (const el of mediaElements) {
        if (!el.paused && typeof el.pause === "function") {
          try {
            el.pause();
          } catch {
            // ignore error
          }
        }
      }
    };

    pauseAllMedia();

    const handlePlayCapture = (event: Event) => {
      const target = event.target;
      if (
        target instanceof HTMLMediaElement &&
        typeof target.pause === "function"
      ) {
        try {
          target.pause();
        } catch {
          // ignore error
        }
      }
    };

    window.addEventListener("play", handlePlayCapture, true);
    window.addEventListener("playing", handlePlayCapture, true);

    return () => {
      window.removeEventListener("play", handlePlayCapture, true);
      window.removeEventListener("playing", handlePlayCapture, true);
    };
  }, [stageCoversPlayer]);
}
