import type {
  OfflineLesson,
  OfflineLibrary,
  OfflineLibrarySnapshot,
} from "@veolms/web-core";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { resolveLessonIdentifier } from "../learning/courseContent";
import { readLearningProgress } from "../learning/learningProgressStorage";
import { authStore } from "../store/auth.store";
import {
  asCourseOverview,
  buildDeviceCourse,
  type DeviceCourse,
  type SavedCourse,
} from "./deviceCourse";

const UNREAD: OfflineLibrarySnapshot = { loaded: false, lessons: [] };

export function useOfflineLibrarySnapshot(library: OfflineLibrary) {
  return useSyncExternalStore(
    useCallback(
      (listener: () => void) => library.subscribe(listener),
      [library],
    ),
    () => library.getSnapshot(),
    () => UNREAD,
  );
}

function readLastLesson(courseSlug: string): number | null {
  try {
    return resolveLessonIdentifier(
      window.localStorage.getItem(
        `veolms-last-lesson-${encodeURIComponent(courseSlug)}`,
      ),
    );
  } catch {
    return null;
  }
}

async function readSavedCourse(
  library: OfflineLibrary,
  courseSlug: string,
): Promise<SavedCourse> {
  // Each read may fail on its own; the course still lists without it.
  const [overview, picture] = await Promise.all([
    Promise.resolve()
      .then(() => library.course(courseSlug))
      .catch(() => null),
    Promise.resolve()
      .then(() => library.coursePicture(courseSlug))
      .catch(() => null),
  ]);
  const userId = authStore.getLastSignedInUserId() ?? undefined;
  return {
    overview: asCourseOverview(overview),
    picture,
    progress: readLearningProgress(userId, courseSlug).items,
    lastLesson: readLastLesson(courseSlug),
    signedIn: Boolean(userId),
  };
}

/**
 * The courses with something on this device, in the library's order. Each is
 * read once, and again when its set of lessons changes, not as a download
 * moves along.
 */
export function useDeviceCourses(library: OfflineLibrary) {
  const { loaded, lessons } = useOfflineLibrarySnapshot(library);
  const groups = useMemo(() => {
    const bySlug = new Map<string, OfflineLesson[]>();
    for (const lesson of lessons) {
      const list = bySlug.get(lesson.courseSlug);
      if (list) list.push(lesson);
      else bySlug.set(lesson.courseSlug, [lesson]);
    }
    return bySlug;
  }, [lessons]);
  const wantedKey = JSON.stringify(
    [...groups].map(([slug, list]) => [
      slug,
      list
        .map((lesson) => lesson.lessonId)
        .sort()
        .join(),
    ]),
  );
  const cache = useRef(new Map<string, { key: string; saved: SavedCourse }>());
  const [read, setRead] = useState<ReadonlyMap<string, SavedCourse>>(
    () => new Map(),
  );

  useEffect(() => {
    let cancelled = false;
    const wanted = JSON.parse(wantedKey) as [string, string][];
    void Promise.all(
      wanted.map(async ([slug, key]) => {
        if (cache.current.get(slug)?.key === key) return;
        const saved = await readSavedCourse(library, slug);
        cache.current.set(slug, { key, saved });
      }),
    ).then(() => {
      if (cancelled) return;
      setRead(
        new Map([...cache.current].map(([slug, { saved }]) => [slug, saved])),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [library, wantedKey]);

  const courses = useMemo(
    () =>
      [...groups].flatMap(([slug, copies]): DeviceCourse[] => {
        const saved = read.get(slug);
        return saved ? [buildDeviceCourse(slug, copies, saved)] : [];
      }),
    [groups, read],
  );

  return {
    courses,
    loaded,
    lessons,
    loading: !loaded || (groups.size > 0 && courses.length === 0),
  };
}
