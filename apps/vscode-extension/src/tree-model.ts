import {
  editorCoursesSchema,
  editorOutlineSchema,
  type EditorCourse,
  type EditorOutline,
  type EditorOutlineLab,
} from "@veolms/contracts";
import type { z } from "zod";

import { ApiError, WrongAccountError } from "./api.ts";
import { FLAVOUR } from "./flavour.ts";
import type { SavedOutlines } from "./saved-outline.ts";
import type { StoredToken } from "./tokens.ts";

/** One request at a time for a thing: the list and a click may ask together. */
function shared<T>(
  reads: Map<string, Promise<T>>,
  key: string,
  read: () => Promise<T>,
): Promise<T> {
  let running = reads.get(key);
  if (!running) {
    running = read().finally(() => {
      if (reads.get(key) === running) reads.delete(key);
    });
    reads.set(key, running);
  }
  return running;
}

/** What `open` receives: notes, a quiz, or the page of a lab. */
export interface OpenArgs {
  site: string;
  courseId: string;
  lessonId: string;
  /** `lab` is a website link's: the outline says whether it opens on this computer. */
  kind: "notes" | "quiz" | "lab" | "online-lab" | "lab-run";
  quizAssignmentId?: string;
  /** The lab, for `lab`, `online-lab` and `lab-run`. */
  assignmentId?: string;
}

/** Which lab a command works on. */
export interface LabArgs {
  site: string;
  courseId: string;
  lessonId: string;
  assignmentId: string;
}

/** Labs, setup and examples exist only for a server that sends `labs` on some lesson. */
export function hasLabs(outline: EditorOutline): boolean {
  return outline.sections.some((section) =>
    section.lessons.some((lesson) => lesson.labs !== undefined),
  );
}

/** Local labs: function and node. Web and react labs stay on the website. */
export const isLocalLab = (lab: EditorOutlineLab): boolean =>
  lab.kind === "function" || lab.kind === "node";

export function lockMessage(reason: string | null): string {
  if (reason === "not_in_access") {
    return "This lesson is locked. Open the course on the website to get access.";
  }
  return "This lesson is locked.";
}

export interface TreeDeps {
  sites: { active(): string | undefined };
  tokens: { get(site: string): Promise<StoredToken | undefined> };
  api: {
    get<S extends z.ZodType>(
      site: string,
      path: string,
      schema: S,
      /** Read only if the site is signed in as this account. */
      account?: string,
    ): Promise<z.infer<S>>;
  };
  /** The last online course list and outlines, shown when the server cannot be reached. */
  saved?: SavedOutlines;
  /** The account signed in to the site now: copies are kept per account. */
  who?(site: string): Promise<string | undefined>;
  /** Told of each outline the site answered with (never of a saved copy). */
  loaded?(outline: EditorOutline): void;
}

/** Only a server we could not reach or that failed may be answered from the saved copy. */
const canUseSaved = (e: unknown) =>
  !(e instanceof ApiError) || e.status === 0 || e.status >= 500;

/** The learner's courses and outlines as last read, free of the editor so it can be tested. */
export function createTreeModel({
  sites,
  tokens,
  api,
  saved,
  who,
  loaded,
}: TreeDeps) {
  const courses = new Map<string, EditorCourse[]>();
  const outlines = new Map<string, EditorOutline>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  const listReads = new Map<string, Promise<EditorCourse[]>>();
  const outlineReads = new Map<string, Promise<EditorOutline>>();
  // Every request takes the next number, so a late reply can be told from a newer one.
  let asks = 0;
  let refreshedAt = 0;
  // A read failed that the live stream's next "ready" makes worth asking again; or that ready came first.
  let missed = false;
  let streamIsUp = false;
  // The number of the request that gave each remembered outline.
  const outlineAt = new Map<string, number>();

  /** Read one course's outline again (the live stream calls this), or everything when no id is given. */
  function refresh(courseId?: string): void {
    missed = streamIsUp = false;
    refreshedAt = ++asks;
    if (courseId) {
      for (const key of outlines.keys())
        if (key.endsWith(`|${courseId}`)) outlines.delete(key);
    } else outlines.clear();
    // Every read on its way is old now: nothing may join it.
    outlineReads.clear();
    // The list is read again too: a course may be new, or gone.
    courses.clear();
    listReads.clear();
    changed();
  }

  /** The site did not answer a read: asked once more when the live stream shows it is there. */
  function miss(error: unknown): void {
    if (
      !canUseSaved(error) &&
      !(error instanceof ApiError && error.status === 429)
    )
      return;
    if (streamIsUp) refresh();
    else missed = true;
  }

  function outline(
    site: string,
    courseId: string,
    reread = false,
    needOnline = false,
  ): Promise<EditorOutline> {
    const read = () => readOutline(site, courseId, reread, needOnline);
    return reread || needOnline
      ? read()
      : shared(outlineReads, `${site}|${courseId}`, read);
  }

  async function readOutline(
    site: string,
    courseId: string,
    /** Skip the remembered copy: a click must see a lock that came after the list was drawn. */
    reread: boolean,
    /** Refuse the saved copy: a throw (ApiError status 0) when the site did not answer. */
    needOnline: boolean,
  ): Promise<EditorOutline> {
    const key = `${site}|${courseId}`;
    const cached = reread ? undefined : outlines.get(key);
    if (cached) return cached;
    const asked = ++asks;
    const account = await who?.(site);
    // What a later request already brought.
    const newer = () =>
      asked < (outlineAt.get(key) ?? 0) ? outlines.get(key) : undefined;
    let fresh: EditorOutline;
    let online = true;
    try {
      fresh = await api.get(
        site,
        `/editor/courses/${encodeURIComponent(courseId)}/outline`,
        editorOutlineSchema,
        account,
      );
      // A reply for an account that has since signed out is not for the one signed in now.
      if ((await who?.(site)) !== account) throw new WrongAccountError(site);
      // Made old by a refresh: the read already on its way since then answers this one too.
      if (asked < refreshedAt)
        return (
          (!needOnline && outlineReads.get(key)) ||
          outline(site, courseId, reread, needOnline)
        );
    } catch (error) {
      // The account may have changed while the request was out: A's copy is not for B.
      if ((await who?.(site)) !== account) throw new WrongAccountError(site);
      // A download wants the site itself: say what went wrong, not "needs the internet".
      if (needOnline) throw error;
      miss(error);
      const copy =
        account !== undefined && canUseSaved(error)
          ? await saved?.readOutline(account, site, courseId)
          : undefined;
      if (!copy) {
        // Looked at after the account, with no await between.
        if ((await who?.(site)) !== account) throw new WrongAccountError(site);
        const later = newer();
        if (later) return later;
        throw error;
      }
      // The account may have changed while the copy was read.
      if ((await who?.(site)) !== account) throw new WrongAccountError(site);
      fresh = copy;
      online = false;
    }
    const later = newer();
    if (later) return later;
    // A saved copy is not remembered, so the next refresh asks the server again.
    if (online) {
      const before = outlines.get(key);
      outlineAt.set(key, asked);
      outlines.set(key, fresh);
      loaded?.(fresh);
      // A click or a download brought something newer than the list on screen was drawn from.
      if (before && JSON.stringify(before) !== JSON.stringify(fresh)) changed();
    }
    // After memory is set: a switch during this write clears the memory, and A's outline is not put back.
    if (online && account !== undefined) {
      const written = saved
        ?.writeOutline(account, site, courseId, fresh)
        .catch(() => {});
      // Only a download must have it on disk; a click does not wait for the disk.
      if (needOnline) await written;
    }
    return fresh;
  }

  /** The signed-in account's courses: from memory, else the site, else its own saved copy. */
  const courseList = (site: string): Promise<EditorCourse[]> =>
    shared(listReads, site, () => readCourseList(site));

  async function readCourseList(site: string): Promise<EditorCourse[]> {
    let list = courses.get(site);
    if (list) return list;
    const asked = ++asks;
    const account = await who?.(site);
    try {
      list = (
        await api.get(site, "/editor/courses", editorCoursesSchema, account)
      ).courses;
      if ((await who?.(site)) !== account) throw new WrongAccountError(site);
      if (asked < refreshedAt) return courseList(site);
      courses.set(site, list);
      if (account !== undefined)
        void saved?.writeCourses(account, site, list).catch(() => {});
    } catch (error) {
      if ((await who?.(site)) !== account) throw new WrongAccountError(site);
      miss(error);
      list =
        account !== undefined && canUseSaved(error)
          ? await saved?.readCourses(account, site)
          : undefined;
      if (!list) throw error;
    }
    return list;
  }

  /** The outline if already known (memory or the saved copy); never asks the server. */
  async function cachedOutline(
    site: string,
    courseId: string,
  ): Promise<EditorOutline | undefined> {
    const known = outlines.get(`${site}|${courseId}`);
    if (known) return known;
    const account = await who?.(site);
    if (account === undefined) return undefined;
    return saved?.readOutline(account, site, courseId).catch(() => undefined);
  }

  /** The course list if already known (memory or the saved copy); never asks the server. */
  async function cachedCourses(
    site: string,
  ): Promise<EditorCourse[] | undefined> {
    const account = await who?.(site);
    if (account === undefined) return undefined;
    return (
      courses.get(site) ??
      saved?.readCourses(account, site).catch(() => undefined)
    );
  }

  return {
    outline,
    cachedOutline,
    cachedCourses,
    /** The signed-in account's courses. */
    courses: courseList,
    /** Shown beside the view's title: who is signed in, and on which site when the build opens any site. */
    async viewDescription(): Promise<string | undefined> {
      const site = sites.active();
      const name = site && (await tokens.get(site))?.userName;
      if (!site || !name) return undefined;
      return FLAVOUR.fixedSite === null
        ? `${name} on ${new URL(site).host}`
        : name;
    },
    refresh,
    /** The live stream opened. `gap`: it was down before, so changes were missed; the first one after a start missed none. */
    streamUp(gap: boolean): void {
      if (gap || missed) refresh();
      else streamIsUp = true;
    },
    onDidChange(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type TreeModel = ReturnType<typeof createTreeModel>;
