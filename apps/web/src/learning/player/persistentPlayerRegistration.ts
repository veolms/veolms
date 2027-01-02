import type { LearningPlayerPresentation } from "./PersistentLearningPlayerHost";

interface PersistentPlayerCleanupState {
  presentation: LearningPlayerPresentation;
  restoreVersionAtRegistration: number;
  currentRestoreVersion: number;
}

/**
 * Registration cleanup runs in a microtask after its learning route unmounts.
 * A restore can win that race, so only the registration version that initiated
 * the cleanup is allowed to demote the still-full player.
 */
export const shouldDemoteDetachedPersistentPlayer = ({
  presentation,
  restoreVersionAtRegistration,
  currentRestoreVersion,
}: PersistentPlayerCleanupState) =>
  presentation === "full" &&
  currentRestoreVersion === restoreVersionAtRegistration;

/**
 * Playing the same course that is already in the mini player should expand
 * into the full lesson player instead of leaving a hollow learning page.
 * Not when another of its lessons was picked: that one is opened.
 */
export const shouldRestoreMiniPlayerForMatchingCourse = ({
  presentation,
  activeCourseRouteKey,
  requestedCourseRouteKey,
  activeLesson,
  pickedLesson,
}: {
  presentation: LearningPlayerPresentation;
  activeCourseRouteKey?: string | null;
  requestedCourseRouteKey?: string | null;
  activeLesson?: number;
  /** The lesson picked in a list; left out, any way into the course. */
  pickedLesson?: number;
}) =>
  presentation === "mini" &&
  Boolean(activeCourseRouteKey) &&
  activeCourseRouteKey === requestedCourseRouteKey &&
  (pickedLesson === undefined || pickedLesson === activeLesson);
