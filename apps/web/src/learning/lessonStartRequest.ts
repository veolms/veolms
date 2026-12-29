import { noteLessonSwitch } from "../lib/scheduleWarmUp";
import type { Lesson } from "./courseContent";
import { getVideoPlaybackBootstrap } from "./videoPlaybackBootstrap";

/**
 * Asks for the start of a lesson the learner has just picked, at the click
 * and not once the page has rendered for it (0.3-0.75 s later on
 * production); the player's own request for it shares this one.
 */
export function requestLessonStart(
  courseSlug: string,
  lessonNumber: number,
  contentType: Lesson[5],
) {
  if (contentType === "quiz") return;
  // Only a video has a first frame to wait for (a reading shows its
  // discussions as before).
  if ((contentType ?? "video") === "video") noteLessonSwitch();
  void getVideoPlaybackBootstrap({ courseSlug, lessonNumber }).catch(
    () => undefined,
  );
}
