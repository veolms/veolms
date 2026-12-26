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
import { useAuthIdentityHint, useAuthStore } from "../store/auth.store";
import {
  asCourseOverview,
  buildDeviceCourse,
  type DeviceCourse,
  type SavedCourse,
} from "./deviceCourse";

/** What is slow to read, and the same whoever is signed in. */
type KeptCourse = Pick<SavedCourse, "overview" | "picture">;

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

export function readLastLesson(courseSlug: string): number | null {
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
): Promise<KeptCourse> {
  // Each read may fail on its own; the course still lists without it.
  const [overview, picture] = await Promise.all([
    Promise.resolve()
      .then(() => library.course(courseSlug))
      .catch(() => null),
    Promise.resolve()
      .then(() => library.coursePicture(courseSlug))
      .catch(() => null),
  ]);
  return { overview: asCourseOverview(overview), picture };
}

/**
 * The courses with something on this device, in the library's order. Each is
 * read once, and again when its set of lessons changes, not as a download
 * moves along. Its progress is the signed-in account's, and follows it.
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
  // What a course is read for again: a lesson added, removed or made ready.
  // A first download saves the course's outline and picture after its lesson
  // is listed, so a read without both is done again when a state changes.
  const wantedKey = JSON.stringify(
    [...groups].map(([slug, list]) => {
      const sorted = [...list].sort((a, b) =>
        a.lessonId.localeCompare(b.lessonId),
      );
      return [
        slug,
        sorted.map((l) => `${l.lessonId}:${l.state === "ready"}`).join(),
        sorted.map((l) => l.state).join(),
      ];
    }),
  );
  const cache = useRef(
    new Map<string, { key: string; states: string; saved: KeptCourse }>(),
  );
  const [read, setRead] = useState<ReadonlyMap<string, KeptCourse>>(
    () => new Map(),
  );

  useEffect(() => {
    let cancelled = false;
    const wanted = JSON.parse(wantedKey) as [string, string, string][];
    void Promise.all(
      wanted.map(async ([slug, key, states]) => {
        const cached = cache.current.get(slug);
        const whole = cached?.saved.overview && cached.saved.picture;
        if (cached?.key === key && (whole || cached.states === states)) return;
        const saved = await readSavedCourse(library, slug);
        // A read overtaken by a newer one must not replace its answer.
        if (!cancelled) cache.current.set(slug, { key, states, saved });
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

  // The session's answer, or until it comes the account this tab remembers.
  // Neither is known to the server's render, so hydration agrees with it.
  const signedInId = useAuthStore((state) => state.user?.id);
  const rememberedId = useAuthIdentityHint()?.userId;
  const userId = signedInId ?? rememberedId;
  const saved = useMemo(
    () =>
      new Map(
        [...read].map(([slug, kept]): [string, SavedCourse] => [
          slug,
          {
            ...kept,
            progress: readLearningProgress(userId, slug).items,
            lastLesson: readLastLesson(slug),
            signedIn: Boolean(userId),
          },
        ]),
      ),
    [read, userId],
  );

  const courses = useMemo(
    () =>
      [...groups].flatMap(([slug, copies]): DeviceCourse[] => {
        const course = saved.get(slug);
        return course ? [buildDeviceCourse(slug, copies, course)] : [];
      }),
    [groups, saved],
  );

  return {
    courses,
    loaded,
    lessons,
    loading: !loaded || (groups.size > 0 && courses.length === 0),
  };
}
