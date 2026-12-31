/**
 * Where a course card leads without the internet: a lesson kept on this
 * device, chosen as the course's card on Downloads chooses it, else the
 * course's page, which says it needs the internet.
 */

import { getOfflineLibrary, type OfflineLibrary } from "@veolms/web-core";
import { readLearningProgress } from "../learning/learningProgressStorage";
import { getCoursePlayerPath } from "../learning/coursePlayerNavigation";
import { authStore } from "../store/auth.store";
import { asCourseOverview, buildDeviceCourse } from "./deviceCourse";
import { readLastLesson } from "./useDeviceLibrary";

/** How long a press waits for the device to be read the first time. */
const READ_WAIT_MS = 2000;

function whenLoaded(library: OfflineLibrary): Promise<void> {
  if (library.getSnapshot().loaded) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(done, READ_WAIT_MS);
    const unsubscribe = library.subscribe(() => {
      if (library.getSnapshot().loaded) done();
    });
  });
}

export async function offlineCoursePath(
  courseSlug: string,
  lessonNumber?: number | string,
): Promise<string> {
  const page = `/courses/${encodeURIComponent(courseSlug)}/overview`;
  const library = getOfflineLibrary();
  if (!library?.supported) return page;
  await whenLoaded(library);
  const copies = library
    .getSnapshot()
    .lessons.filter((lesson) => lesson.courseSlug === courseSlug);
  if (copies.length === 0) return page;
  const overview = await library.course(courseSlug).catch(() => null);
  const userId =
    authStore.getState().user?.id ?? authStore.getIdentityHint()?.userId;
  const { playNumber } = buildDeviceCourse(courseSlug, copies, {
    overview: asCourseOverview(overview),
    picture: null,
    progress: readLearningProgress(userId, courseSlug).items,
    lastLesson: readLastLesson(courseSlug),
    signedIn: Boolean(userId),
  });
  const asked = copies.find(
    (copy) => copy.playable && copy.lessonNumber === Number(lessonNumber),
  );
  return getCoursePlayerPath(courseSlug, asked?.lessonNumber ?? playNumber);
}
