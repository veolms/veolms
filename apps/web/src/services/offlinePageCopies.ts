import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { EnrolledCourse } from "@veolms/contracts";
import {
  getOfflineDataProvider,
  type OfflinePageAnswer,
} from "@veolms/web-core";
import { getConnectionState, subscribeConnection } from "../lib/connection";
import { hasTeamRole } from "../shell/workspaceRole";
import { authStore } from "../store/auth.store";
import { readSessionPresence } from "../store/sessionPresence";
import { isOfflineCopy } from "./accountSessionCopies";
import { courseKeys } from "./courses/courses.keys";
import { enrolledCoursesQueryOptions, enrollmentKeys } from "./enrollments";

/**
 * What a learner's pages are drawn from, kept on the device by the offline
 * provider (a plugin; without one, nothing happens), so they open as last
 * seen without the internet, or when nothing answers. Home and Courses are
 * marked `offline` in `accountSessionCopies.ts`, for every account; the rest
 * is `KEPT` below, for learners only: a team account's lists hold other
 * people's work. Never here: payments, prices of courses to buy, codes,
 * other people's profiles.
 *
 * The provider keeps them for the signed-in account, at most 30 days and
 * within a size, the oldest going first, and drops them when the session
 * ends. What belongs to a course goes when the access to it does.
 */

interface Kept {
  /** How the query's key starts. */
  key: QueryKey;
  /** Of one course: only kept while the learner has it. */
  ofCourse?: boolean;
  except?: (queryKey: QueryKey) => boolean;
}

const KEPT: readonly Kept[] = [
  // Its page, with the lessons and their files; the description of a lesson.
  {
    key: courseKeys.overviews(),
    ofCourse: true,
    except: (key) => key[2] === courseKeys.accessList()[2],
  },
  { key: ["learning-progress"], ofCourse: true },
  { key: ["lesson-notes", "learner"], ofCourse: true, except: isMedia },
  { key: ["learning-interactions", "lesson-discussions"], ofCourse: true },
  { key: ["learning-interactions", "lesson-threads"], ofCourse: true },
  {
    key: ["learning-interactions", "lesson-interaction-counts"],
    ofCourse: true,
  },
  { key: ["learning-interactions", "discussions-workspace"], ofCourse: true },
  { key: ["learning-interactions", "thread"], ofCourse: true },
  { key: ["learning-interactions", "replies"], ofCourse: true },
  { key: ["learning-interactions", "notes"], ofCourse: true },
  { key: ["learning-interactions", "note"], ofCourse: true },
  { key: ["quizzes", "assignments", "course"], ofCourse: true },
  { key: ["quizzes", "result"], ofCourse: true },
  { key: ["quizzes", "assignments", "mine"] },
  { key: ["quizzes", "mine"] },
  { key: ["quizzes", "history"] },
  { key: ["coding-practice", "course-practice"], ofCourse: true },
  { key: ["coding-practice", "lecture-practice"], ofCourse: true },
  {
    key: ["coding-practice", "practice"],
    ofCourse: true,
    except: (key) => key.length > 3,
  },
  { key: ["coding-practice", "submissions"], ofCourse: true },
  { key: ["coding-practice", "stats"] },
  { key: ["coding-practice", "practice-courses"] },
  { key: ["learning-goals", "settings"] },
  // The learner's own days: another member's have a name in the key.
  { key: ["learning-goals", "history", ""] },
  { key: ["notifications", "list"] },
  { key: ["notifications", "summary"] },
  { key: ["notifications", "preferences"] },
  { key: ["notifications", "quiet-hours"] },
  { key: ["settings"], except: (key) => key.length > 2 },
];

function isMedia(key: QueryKey) {
  return key[4] === "media";
}

const keptKind = (queryKey: QueryKey): Kept | undefined =>
  KEPT.find(
    ({ key, except }) =>
      key.every((part, index) => part === queryKey[index]) &&
      !except?.(queryKey),
  );

const WRITE_DELAY_MS = 1500;
/** Of a list that loads on as it is scrolled. */
const PAGES_KEPT = 2;

const firstPages = (value: unknown): unknown => {
  const list = value as { pages?: unknown[]; pageParams?: unknown[] };
  return Array.isArray(list.pages) && Array.isArray(list.pageParams)
    ? {
        pages: list.pages.slice(0, PAGES_KEPT),
        pageParams: list.pageParams.slice(0, PAGES_KEPT),
      }
    : value;
};

const isOpen = ({ accessExpiresAt }: EnrolledCourse) =>
  !accessExpiresAt || Date.parse(accessExpiresAt) > Date.now();

const enrolledKey = JSON.stringify(enrollmentKeys.courses());
const enrolledIn = (value: unknown) =>
  (value as { courses?: EnrolledCourse[] } | null | undefined)?.courses ?? [];

/** Whether the learner has the course of this key; undefined: not known yet. */
function hasCourse(client: QueryClient, courseKey: unknown) {
  const list = client.getQueryData(enrollmentKeys.courses());
  if (list === undefined) return undefined;
  return enrolledIn(list).some(
    (course) =>
      isOpen(course) &&
      (course.courseId === courseKey || course.courseSlug === courseKey),
  );
}

/** Those of an answer's courses the learner can no longer open. */
const isOfAny = (answer: OfflinePageAnswer, courses: EnrolledCourse[]) => {
  if (courses.length === 0) return false;
  const words = answer.key + JSON.stringify(answer.value);
  return courses.some(
    ({ courseId, courseSlug }) =>
      words.includes(courseId) || words.includes(`"${courseSlug}"`),
  );
};

const isOfCourse = (key: string) =>
  Boolean(keptKind(JSON.parse(key) as QueryKey)?.ofCourse);

/** Empties the kept answers of courses that are gone from the new list. */
async function forgetLostCourses(userId: string, now: unknown) {
  const provider = getOfflineDataProvider();
  const answers = (await provider?.readPageAnswers?.(userId)) ?? [];
  const before = enrolledIn(answers.find((a) => a.key === enrolledKey)?.value);
  const open = new Set(
    enrolledIn(now)
      .filter(isOpen)
      .map(({ courseId }) => courseId),
  );
  const lost = before.filter(({ courseId }) => !open.has(courseId));
  const emptied = answers
    .filter(
      (answer) =>
        answer.value !== null &&
        isOfCourse(answer.key) &&
        isOfAny(answer, lost),
    )
    .map(({ key }) => ({ key, value: null, savedAt: Date.now() }));
  if (emptied.length > 0) await provider?.keepPageAnswers?.(userId, emptied);
}

/** Lets go of what is not written yet; settles once nothing is being written. */
let dropUnwritten = (): Promise<unknown> => Promise.resolve();

/** Keeps the answers as the server gives them. Returns the unsubscriber. */
export function startOfflinePageCopies(client: QueryClient): () => void {
  let fresh = new Map<string, OfflinePageAnswer>();
  let owner: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = Promise.resolve();
  dropUnwritten = () => {
    fresh.clear();
    return writing;
  };

  const flush = () => {
    timer = undefined;
    const provider = getOfflineDataProvider();
    const user = authStore.getState().user;
    if (!provider?.keepPageAnswers) return fresh.clear();
    // Presence is shared by the tabs: signed out in another one, too.
    if (!user || !readSessionPresence()) return;
    const answers: OfflinePageAnswer[] = [];
    let unknownCourse = false;
    for (const [key, answer] of fresh) {
      const queryKey = JSON.parse(key) as QueryKey;
      if (!isOfflineCopy(queryKey, answer.value)) {
        // Only their own work is in a learner's lists.
        if (hasTeamRole(user.roles)) continue;
        // A course's page is there for anyone, with its price.
        if (queryKey[0] === courseKeys.all[0]) {
          const has = hasCourse(client, queryKey[2]);
          if (has === undefined) {
            unknownCourse = true;
            continue;
          }
          if (!has) {
            fresh.delete(key);
            continue;
          }
        }
      }
      fresh.delete(key);
      answers.push(answer);
    }
    // A lesson's page alone does not ask for their courses. The answer comes
    // by here again, with those that wait for it.
    if (unknownCourse) {
      void client.prefetchQuery(enrolledCoursesQueryOptions());
    }
    if (answers.length === 0) return;
    const courses = answers.find((answer) => answer.key === enrolledKey);
    writing = writing
      .then(() =>
        courses ? forgetLostCourses(user.id, courses.value) : undefined,
      )
      .then(() => {
        if (authStore.getState().user?.id !== user.id) return undefined;
        return provider.keepPageAnswers?.(user.id, answers);
      })
      .catch(() => undefined);
  };
  // Not restarted by later changes, so a busy page still gets written.
  const soon = () => {
    timer ??= setTimeout(flush, WRITE_DELAY_MS);
  };

  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type === "removed") {
      // Dropped from memory with nothing to ask for it again.
      if (getConnectionState() !== "online" && keptKind(event.query.queryKey))
        restoreSoon();
      return;
    }
    if (event.type !== "updated" || event.action.type !== "success") return;
    // Only what the server said: a change made here may still wait to be
    // sent, and is shown again from where it waits.
    if (event.action.manual) return;
    const { queryKey, state } = event.query;
    if (!isOfflineCopy(queryKey, state.data) && !keptKind(queryKey)) return;
    if (!state.data) return;
    const key = JSON.stringify(queryKey);
    fresh.set(key, {
      key,
      value: firstPages(state.data),
      savedAt: state.dataUpdatedAt,
    });
    soon();
  });

  // The account may be known after its first answers; those of one that left
  // are not written for the next.
  const unwatch = authStore.subscribe(() => {
    const id = authStore.getState().user?.id ?? null;
    if (id === owner) return;
    if (owner !== null) fresh = new Map();
    owner = id;
    if (id && fresh.size > 0) soon();
  });

  // Not lost when the learner leaves the page before that.
  const onHidden = () => {
    if (document.visibilityState !== "hidden" || !timer) return;
    clearTimeout(timer);
    flush();
  };
  document.addEventListener("visibilitychange", onHidden);

  let restoring: ReturnType<typeof setTimeout> | undefined;
  const restoreSoon = () => {
    restoring ??= setTimeout(() => {
      restoring = undefined;
      const userId = authStore.getState().user?.id;
      if (userId) void restoreOfflinePages(client, userId);
    });
  };
  let was = getConnectionState();
  const unlisten = subscribeConnection(() => {
    const now = getConnectionState();
    if (was === "online" && now !== "online") restoreSoon();
    was = now;
  });

  return () => {
    unsubscribe();
    unwatch();
    unlisten();
    document.removeEventListener("visibilitychange", onHidden);
    clearTimeout(timer);
    clearTimeout(restoring);
  };
}

/**
 * Puts the kept answers in the query cache, with when they were given, never
 * over fresher ones: what pages show while nothing answers.
 */
export async function restoreOfflinePages(
  client: QueryClient,
  userId: string,
): Promise<void> {
  const generation = authStore.getWriteGeneration();
  const answers =
    (await getOfflineDataProvider()
      ?.readPageAnswers?.(userId)
      .catch(() => undefined)) ?? [];
  // Signed out, or in as somebody else, meanwhile.
  if (generation !== authStore.getWriteGeneration()) return;
  const ended = enrolledIn(
    answers.find((answer) => answer.key === enrolledKey)?.value,
  ).filter((course) => !isOpen(course));
  for (const answer of answers) {
    let queryKey: QueryKey;
    try {
      queryKey = JSON.parse(answer.key) as QueryKey;
    } catch {
      continue;
    }
    if (!Array.isArray(queryKey) || !answer.value) continue;
    const kind = keptKind(queryKey);
    if (!kind && !isOfflineCopy(queryKey, answer.value)) continue;
    if (kind?.ofCourse && isOfAny(answer, ended)) continue;
    const state = client.getQueryState(queryKey);
    if (state?.data !== undefined && state.dataUpdatedAt >= answer.savedAt) {
      continue;
    }
    const query = client
      .getQueryCache()
      // Stays in memory: without the internet nothing could bring it back.
      .build(client, { queryKey, gcTime: Infinity });
    query.setData(answer.value, { updatedAt: answer.savedAt, manual: true });
    // However new, it is asked again once the server can be.
    query.invalidate();
  }
}

/** What the kept answers take on this device; `null` when none are kept here. */
export async function getSavedPagesSize(
  userId: string,
): Promise<number | null> {
  const provider = getOfflineDataProvider();
  if (!provider?.readPageAnswers || !provider.keepPageAnswers) return null;
  const answers = await provider.readPageAnswers(userId).catch(() => null);
  if (!answers) return null;
  const kept = answers.filter(({ value }) => value !== null);
  return kept.length > 0 ? new Blob([JSON.stringify(kept)]).size : 0;
}

/**
 * Empties the kept answers one by one: `forgetPageAnswers` would also forget
 * who is signed in, and downloads would not open without the internet.
 */
export async function clearSavedPages(
  client: QueryClient,
  userId: string,
): Promise<void> {
  await dropUnwritten();
  const provider = getOfflineDataProvider();
  const answers = (await provider?.readPageAnswers?.(userId)) ?? [];
  await provider?.keepPageAnswers?.(
    userId,
    answers.map(({ key }) => ({ key, value: null, savedAt: Date.now() })),
  );
  // Asked for again when next opened, and so kept again.
  await client.invalidateQueries({
    predicate: ({ queryKey, state }) =>
      Boolean(keptKind(queryKey)) || isOfflineCopy(queryKey, state.data),
    refetchType: "none",
  });
}
