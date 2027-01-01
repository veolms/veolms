import type { EditorOutline } from "@veolms/contracts";

import { ApiError, wayOut } from "./api.ts";
import { isLocalLab, type TreeModel } from "./tree-model.ts";

export type BarLab = {
  lessonId: string;
  assignmentId: string;
  title: string;
  done: boolean;
  here: boolean;
  /** Runs on the website only. */
  online: boolean;
};

export type BarCourse = {
  id: string;
  title: string;
  open: boolean;
  done: number;
  total: number;
  lectures: { title: string; labs: BarLab[] }[];
};

export type BarModel =
  | { kind: "loading" }
  | { kind: "signedOut" }
  | { kind: "paused" }
  | { kind: "noSite" }
  | { kind: "error"; text: string }
  | {
      kind: "courses";
      courses: BarCourse[];
      failed: { id: string; title: string; text: string }[];
    };

/** The course's labs by lesson, in outline order. A locked lesson shows none. */
export const lecturesOf = (
  outline: EditorOutline,
  here?: string,
): BarCourse["lectures"] =>
  outline.sections
    .flatMap((section) => section.lessons)
    .filter((lesson) => !lesson.locked && lesson.labs?.length)
    .map((lesson) => ({
      title: lesson.title,
      labs: lesson.labs!.map((lab) => ({
        lessonId: lesson.id,
        assignmentId: lab.assignmentId,
        title: lab.title,
        done: lab.done,
        here: lab.assignmentId === here,
        online: !isLocalLab(lab),
      })),
    }));

const labsIn = (lectures: BarCourse["lectures"]) =>
  lectures.flatMap((lecture) => lecture.labs);

const words = (error: unknown, forbidden: string) =>
  error instanceof ApiError && error.status === 403
    ? forbidden
    : `Could not load. ${wayOut(error)}`;

export function createLabsList(deps: {
  model: Pick<
    TreeModel,
    "courses" | "outline" | "cachedCourses" | "cachedOutline"
  >;
  site(): string | undefined;
  who(site: string): Promise<string | undefined>;
  last(
    site: string,
  ): Promise<{ courseId: string; assignmentId?: string } | undefined>;
  opened: {
    get(courseId: string): boolean | undefined;
    set(courseId: string, open: boolean): Thenable<void>;
  };
}): {
  read(): Promise<BarModel | undefined>;
  /** The list from the saved copy, with no request to the site; undefined when it cannot be told whole. */
  saved(): Promise<BarModel | undefined>;
  toggle(courseId: string): Promise<void>;
} {
  // What the last read drew open, so a first click on a course turns over what is on screen.
  const drawn = new Map<string, boolean>();

  /** A course the site says has no labs is not asked about; an older site never says. */
  const outlineFor = async <T>(
    course: { hasLabs?: boolean },
    read: () => Promise<T>,
  ): Promise<T | null> => (course.hasLabs === false ? null : read());

  type Last = { courseId: string; assignmentId?: string } | undefined;
  type Found = {
    course: { id: string; title: string };
    lectures: BarCourse["lectures"];
  };
  const lectures = (outline: EditorOutline | null, last: Last) =>
    outline ? lecturesOf(outline, last?.assignmentId) : [];

  async function readFor(site: string): Promise<BarModel> {
    let courses;
    try {
      courses = await deps.model.courses(site);
    } catch (error) {
      return error instanceof ApiError && error.status === 401
        ? { kind: "signedOut" }
        : {
            kind: "error",
            text: words(error, "You do not have access to these courses."),
          };
    }
    const last = await deps.last(site).catch(() => undefined);
    // shortcut: reads the outline of every course that has labs, ask the server for one labs list if learners have dozens
    const read = await Promise.all(
      courses.map((course) =>
        outlineFor(course, () => deps.model.outline(site, course.id)).then(
          (outline) => ({
            course,
            lectures: lectures(outline, last),
          }),
          (error: unknown) => ({ course, error }),
        ),
      ),
    );
    const failed: { id: string; title: string; text: string }[] = [];
    const found: Found[] = [];
    for (const entry of read) {
      const { id, title } = entry.course;
      if ("error" in entry)
        failed.push({
          id,
          title,
          text: words(entry.error, "You are not enrolled in this course."),
        });
      else found.push(entry);
    }
    return { kind: "courses", courses: listed(found, last), failed };
  }

  /** The courses that have labs, each open or folded. */
  function listed(found: Found[], last: Last): BarCourse[] {
    const shown: BarCourse[] = [];
    for (const { course, lectures } of found) {
      const labs = labsIn(lectures);
      if (labs.length === 0) continue;
      shown.push({
        id: course.id,
        title: course.title,
        open: false,
        done: labs.filter((lab) => lab.done).length,
        total: labs.length,
        lectures,
      });
    }
    const current = shown.find((c) => c.id === last?.courseId) ?? shown[0];
    for (const course of shown) {
      // Once drawn open it stays so: another lab opening must not fold it.
      course.open =
        deps.opened.get(course.id) ??
        (drawn.get(course.id) || course === current);
      drawn.set(course.id, course.open);
    }
    return shown;
  }

  /** What was read for one account, or site, is never drawn for the next. */
  async function forNow<T>(
    read: (site: string) => Promise<T>,
  ): Promise<T | BarModel | undefined> {
    const site = deps.site();
    if (!site) return { kind: "noSite" };
    const account = await deps.who(site);
    if (account === undefined) return { kind: "signedOut" };
    const model = await read(site);
    return deps.site() === site && (await deps.who(site)) === account
      ? model
      : undefined;
  }

  async function savedFor(site: string): Promise<BarModel | undefined> {
    const courses = await deps.model.cachedCourses(site);
    if (!courses) return undefined;
    const last = await deps.last(site).catch(() => undefined);
    const outlines = await Promise.all(
      courses.map((course) =>
        outlineFor(course, () => deps.model.cachedOutline(site, course.id)),
      ),
    );
    // A course with no copy would be left off the list as if it had no labs.
    if (outlines.includes(undefined)) return undefined;
    const shown = listed(
      courses.map((course, at) => ({
        course,
        lectures: lectures(outlines[at]!, last),
      })),
      last,
    );
    // "No labs" is only the site's to say.
    return shown.length
      ? { kind: "courses", courses: shown, failed: [] }
      : undefined;
  }

  return {
    read: () => forNow(readFor),
    async saved() {
      const model = await forNow(savedFor);
      return model?.kind === "courses" ? model : undefined;
    },
    async toggle(courseId) {
      const open = !(deps.opened.get(courseId) ?? drawn.get(courseId));
      await deps.opened.set(courseId, open);
    },
  };
}

/** Where a lab sits in its course, over the same labs the bar counts; prev and next skip labs that run only on the website. */
export function labPlace(
  outline: EditorOutline,
  assignmentId: string,
): { n: number; total: number; prev?: BarLab; next?: BarLab } | undefined {
  const labs = labsIn(lecturesOf(outline));
  const at = labs.findIndex((lab) => lab.assignmentId === assignmentId);
  if (at < 0) return undefined;
  return {
    n: at + 1,
    total: labs.length,
    prev: labs.slice(0, at).findLast((lab) => !lab.online),
    next: labs.slice(at + 1).find((lab) => !lab.online),
  };
}

/** The next unfinished lab that runs in VS Code: later in its course, earlier in it, then the other courses in order. */
export function nextInBar(
  courses: BarCourse[],
  from?: { courseId: string; assignmentId?: string },
): { courseId: string; lab: BarLab } | undefined {
  const own = courses.find((c) => c.id === from?.courseId);
  const order = own ? [own, ...courses.filter((c) => c !== own)] : courses;
  for (const course of order) {
    let labs = labsIn(course.lectures);
    if (course === own) {
      const at = labs.findIndex(
        (lab) => lab.assignmentId === from?.assignmentId,
      );
      if (at >= 0) labs = [...labs.slice(at + 1), ...labs.slice(0, at)];
    }
    const lab = labs.find((l) => !l.done && !l.online);
    if (lab) return { courseId: course.id, lab };
  }
  return undefined;
}

const allLabs = (courses: BarCourse[]) =>
  courses.flatMap((course) =>
    labsIn(course.lectures).map((lab) => ({ courseId: course.id, lab })),
  );

/** With no lab open: the one the learner was on while it is unfinished, else the next one. */
export function continueInBar(
  courses: BarCourse[],
): { courseId: string; lab: BarLab } | undefined {
  const on = allLabs(courses).find((entry) => entry.lab.here);
  if (on && !on.lab.done && !on.lab.online) return on;
  return nextInBar(
    courses,
    on && { courseId: on.courseId, assignmentId: on.lab.assignmentId },
  );
}

/** What a pass with no next lab says: all passed, or only those that run here. `passed` is the lab just done, which the list may not know yet. */
export function allPassed(
  courses: BarCourse[],
  passed: string,
): "all" | "here" | undefined {
  const labs = allLabs(courses);
  // No list, no claim.
  if (!labs.length) return undefined;
  return labs.every(({ lab }) => lab.done || lab.assignmentId === passed)
    ? "all"
    : "here";
}
