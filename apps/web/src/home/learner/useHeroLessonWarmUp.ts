import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { readyLessonToOpen } from "../../learning/lessonOpenIntent";
import { subscribeToLearningMiniPlayer } from "../../learning/player/learningMiniPlayerStore";

/**
 * Gets the lesson the home page leads with ready before the learner presses
 * Enter, so it opens as if they had never left it: once the page is idle,
 * everything `readyLessonToOpen` fetches (the course's curriculum and access
 * answer, the learner's progress, the player's code, and the lesson's video
 * from where the learner left off), as every other way into a lesson does
 * on a hover (see learning/lessonOpenIntent). The lesson page's code and
 * stylesheets are fetched by `<PrefetchPageLinks>` beside the hero (see
 * LearnerHome).
 *
 * Skipped on a connection that asks to save data (preloadLessonPlayback
 * fetches only the small start-up answer then). Nothing is cancelled when
 * the learner goes elsewhere: the video preload is the page's one
 * speculative preload, which the next one (a hovered lesson) replaces.
 * Done again when the small player closes over the home page: the lesson it
 * was playing could not be prepared while it did.
 */
export function useHeroLessonWarmUp(
  lesson: { courseSlug: string; lessonNumber: number } | null,
) {
  const queryClient = useQueryClient();
  const courseSlug = lesson?.courseSlug;
  const lessonNumber = lesson?.lessonNumber;

  useEffect(() => {
    if (!courseSlug || !lessonNumber) return undefined;
    let cancelled = false;
    const warm = () => {
      if (cancelled) return;
      readyLessonToOpen(queryClient, courseSlug, lessonNumber);
    };
    // After what the home page itself needs: its own requests come first.
    const warmWhenIdle = () => {
      if (typeof window.requestIdleCallback === "function") {
        const handle = window.requestIdleCallback(warm, { timeout: 1500 });
        return () => window.cancelIdleCallback(handle);
      }
      const timer = window.setTimeout(warm, 300);
      return () => window.clearTimeout(timer);
    };
    let cancelPending = warmWhenIdle();
    const unsubscribe = subscribeToLearningMiniPlayer(() => {
      cancelPending();
      cancelPending = warmWhenIdle();
    });
    return () => {
      cancelled = true;
      unsubscribe();
      cancelPending();
    };
  }, [courseSlug, lessonNumber, queryClient]);
}
