import {
  editorCoursesSchema,
  editorOutlineSchema,
  type EditorCourse,
  type EditorOutline,
  type EditorOutlineLab,
} from "@veolms/contracts";
import type { z } from "zod";

import { ApiError, wayOut, WrongAccountError } from "./api.ts";
import { FLAVOUR, id } from "./flavour.ts";
import type { LastOpened } from "./last-opened.ts";
import type { SavedOutlines } from "./saved-outline.ts";
import type { StoredToken } from "./tokens.ts";

type Lesson = EditorOutline["sections"][number]["lessons"][number];
type Section = EditorOutline["sections"][number];

/** `parent` is the row this one was listed under (none at the top): reveal walks up it. */
export type TreeNode = { parent?: TreeNode } & (
  | {
      kind: "message";
      id: string;
      label: string;
      command?: string;
      args?: unknown[];
      /** A codicon id. */
      icon?: string;
    }
  | {
      kind: "course";
      id: string;
      site: string;
      course: EditorCourse;
      /** The course the learner is in (or their only one): its row opens by itself. */
      current: boolean;
    }
  | {
      /** "My other courses". */
      kind: "others";
      id: string;
      courses: TreeNode[];
    }
  | {
      kind: "section";
      id: string;
      site: string;
      courseId: string;
      section: Section;
    }
  | {
      kind: "lesson";
      id: string;
      site: string;
      courseId: string;
      lesson: Lesson;
    }
  | {
      kind: "child";
      id: string;
      site: string;
      courseId: string;
      lesson: Lesson;
      child: "notes" | "quiz";
    }
  | {
      kind: "lab";
      id: string;
      site: string;
      courseId: string;
      lesson: Lesson;
      lab: EditorOutlineLab;
      /** Read when the row is listed: the learner has run checks on it. */
      started?: boolean;
    }
);

/** URI scheme of lab rows; the editor's file decorations match on it. */
export const LAB_SCHEME = `${FLAVOUR.name}-lab`;
/** The same for the lesson the learner is in. */
export const HERE_SCHEME = `${FLAVOUR.name}-here`;

type Count = NonNullable<EditorCourse["progress"]>;

const countOf = (lessons: Lesson[]): Count => ({
  done: lessons.filter((l) => l.done).length,
  total: lessons.length,
});

/** Never 100% with a lesson left, never 0% with one done. */
function percentOf({ done, total }: Count): string {
  const rounded = Math.round((done / total) * 100);
  const percent =
    done === total ? 100 : Math.min(99, Math.max(done ? 1 : 0, rounded));
  return `${percent}%`;
}

/** One request at a time for a thing: reveal looks rows up while the view draws them. */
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

export interface NodeView {
  id: string;
  label: string;
  description?: string;
  /** A screen reader reads it in place of the row: it names the row too. */
  tooltip?: string;
  /** A codicon id; `color` is a theme colour id. */
  icon?: { id: string; color?: string };
  /** Labs only: lets the editor decorate the row with pass or fail. */
  resourceUri?: string;
  collapsible: "none" | "collapsed" | "expanded";
  /** What the view's menus match on (`viewItem == ...`). */
  contextValue?: "course" | "course-labs" | "section" | "lab";
  command?: { command: string; title: string; arguments?: unknown[] };
}

/** What `open` receives: Task 7 turns it into a panel. */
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

/** A lab row's command arguments, also what the row's menu buttons receive. */
export function labArgsOf(node: Extract<TreeNode, { kind: "lab" }>): LabArgs {
  return {
    site: node.site,
    courseId: node.courseId,
    lessonId: node.lesson.id,
    assignmentId: node.lab.assignmentId,
  };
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
  /** True for a build that opens one site: the view's welcome asks for the sign-in, not a row. */
  fixedSite: boolean;
  /** True when the learner has run checks on this lab (so it is started, not just unopened). */
  started?: (site: string, assignmentId: string) => boolean | Promise<boolean>;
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
  /** What the signed-in account opened last on this site: where the learner is. */
  last?(
    site: string,
  ): Promise<
    | Pick<LastOpened, "kind" | "courseId" | "lessonId" | "assignmentId">
    | undefined
  >;
  /**
   * The item to pick up where the learner stopped, or with `start` the first lab, if any:
   * shown as the first row. `only` is the id of the one course in the list being drawn.
   */
  continueRow?(
    site: string,
    only: string | undefined,
  ): Promise<{ title: string; start: boolean } | undefined>;
  /** Told of each outline the site answered with (never of a saved copy). */
  loaded?(outline: EditorOutline): void;
  /** The last "Download for offline" result for a section (until VS Code restarts), shown on its row. */
  sectionNote?(site: string, sectionId: string): string | undefined;
  /** Titles that the last download for that section could not get: the row's tooltip. */
  sectionFailed?(site: string, sectionId: string): string[];
}

/** Only a server we could not reach or that failed may be answered from the saved copy. */
const canUseSaved = (e: unknown) =>
  !(e instanceof ApiError) || e.status === 0 || e.status >= 500;

function message(
  id: string,
  label: string,
  command?: string,
  args?: unknown[],
): TreeNode {
  return { kind: "message", id, label, command, args };
}

function failure(nodeId: string, error: unknown, forbidden: string): TreeNode {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 401)
    return message(nodeId, "Signed out. Press Sign in.", id("signIn"));
  if (status === 403) return message(nodeId, forbidden);
  return message(nodeId, `Could not load. ${wayOut(error)}`);
}

/** The tree's data and shape, free of the editor so it can be tested. */
export function createTreeModel({
  sites,
  tokens,
  api,
  started,
  saved,
  who,
  last,
  continueRow,
  sectionNote,
  sectionFailed,
  fixedSite,
  loaded,
}: TreeDeps) {
  const courses = new Map<string, EditorCourse[]>();
  const outlines = new Map<string, EditorOutline>();
  // Whether each course's outline has labs: kept across refresh, so the row's button does not flicker.
  const hasLabsByCourse = new Map<string, boolean>();
  // Lessons done per course from its outline, kept across refresh so the row does not blink.
  const progressByCourse = new Map<string, Count>();
  const courseRows = new Map<string, Extract<TreeNode, { kind: "course" }>>();
  const listeners = new Set<(node?: TreeNode) => void>();
  const listReads = new Map<string, Promise<EditorCourse[]>>();
  const outlineReads = new Map<string, Promise<EditorOutline>>();
  // Every request takes the next number, so a late reply can be told from a newer one.
  let asks = 0;
  let refreshedAt = 0;
  // The number of the request that gave each course's count.
  const countedAt = new Map<string, number>();
  // The same for each remembered outline.
  const outlineAt = new Map<string, number>();
  // The lesson marked "You are here".
  let here: { site: string; courseId: string; lessonId: string } | undefined;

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
    /** Skip the remembered copy: a click must see a lock that came after the row was drawn. */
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
    let listed = false;
    try {
      fresh = await api.get(
        site,
        `/editor/courses/${encodeURIComponent(courseId)}/outline`,
        editorOutlineSchema,
        account,
      );
      // A reply for an account that has since signed out is not for the one signed in now.
      if ((await who?.(site)) !== account) throw new WrongAccountError(site);
      if (asked < refreshedAt)
        return readOutline(site, courseId, reread, needOnline);
    } catch (error) {
      // The account may have changed while the request was out: A's copy is not for B.
      if ((await who?.(site)) !== account) throw new WrongAccountError(site);
      // A download wants the site itself: say what went wrong, not "needs the internet".
      if (needOnline) throw error;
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
      fresh = copy;
      online = false;
      const list = await saved
        ?.readCourses(account!, site)
        .catch(() => undefined);
      listed = !!list?.find((c) => c.id === courseId)?.progress;
      if ((await who?.(site)) !== account) throw new WrongAccountError(site);
    }
    const later = newer();
    if (later) return later;
    // A saved copy is not remembered, so the next refresh asks the server again.
    if (online) {
      outlineAt.set(key, asked);
      outlines.set(key, fresh);
      loaded?.(fresh);
    }
    const labs = hasLabs(fresh);
    const before = progressByCourse.get(key);
    // A saved outline's count never replaces a known one or the saved list's, nor a late reply's a newer one.
    const count = (
      online ? asked < (countedAt.get(key) ?? 0) : before || listed
    )
      ? before
      : countOf(fresh.sections.flatMap((s) => s.lessons));
    if (online) countedAt.set(key, Math.max(asked, countedAt.get(key) ?? 0));
    if (
      (hasLabsByCourse.get(key) ?? false) !== labs ||
      before?.done !== count?.done ||
      before?.total !== count?.total
    ) {
      hasLabsByCourse.set(key, labs);
      if (count) progressByCourse.set(key, count);
      // The button or the count changes: draw that one row again.
      const row = courseRows.get(key);
      if (row) for (const listener of listeners) listener(row);
    }
    // After memory is set: a switch during this write clears the memory, and A's outline is not put back.
    if (online && account !== undefined)
      await Promise.allSettled([
        saved?.writeOutline(account, site, courseId, fresh),
        count && saved?.writeProgress(account, site, courseId, count),
      ]);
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
      if (asked < refreshedAt) return readCourseList(site);
      list = list.map((course) => {
        const key = `${site}|${course.id}`;
        // An outline asked for later has counted this course already.
        if (asked < (countedAt.get(key) ?? 0))
          return { ...course, progress: progressByCourse.get(key) };
        if (course.progress) {
          progressByCourse.set(key, course.progress);
          countedAt.set(key, asked);
        }
        return course;
      });
      courses.set(site, list);
      if (account !== undefined)
        await saved?.writeCourses(account, site, list).catch(() => {});
    } catch (error) {
      if ((await who?.(site)) !== account) throw new WrongAccountError(site);
      list =
        account !== undefined && canUseSaved(error)
          ? await saved?.readCourses(account, site)
          : undefined;
      if (!list) throw error;
    }
    return list;
  }

  /**
   * The course rows of the top level: the current course open and the rest
   * under "My other courses", or every course when there is no current one.
   */
  function courseRowsFor(
    site: string,
    list: EditorCourse[],
    lastCourse: string | undefined,
  ): TreeNode[] {
    const rootId = `site:${site}`;
    const row = (
      course: EditorCourse,
      under: string,
      current = false,
    ): TreeNode => ({
      kind: "course",
      id: `${under}/c:${course.id}`,
      site,
      course,
      current,
    });
    const current =
      list.find((c) => c.id === lastCourse) ??
      (list.length === 1 ? list[0] : undefined);
    if (!current) return list.map((course) => row(course, rootId));
    // Its own id: VS Code remembers open or closed by id.
    const rows = [row(current, `${rootId}/current`, true)];
    const rest = list.filter((c) => c !== current);
    if (rest.length)
      rows.push({
        kind: "others",
        id: `${rootId}/others`,
        courses: rest.map((course) => row(course, `${rootId}/others`)),
      });
    return rows;
  }

  async function children(node: TreeNode | undefined): Promise<TreeNode[]> {
    const rows = await list(node);
    // Only rows the view was given can be redrawn: VS Code knows them by object.
    for (const row of rows)
      if (row.kind === "course")
        courseRows.set(`${row.site}|${row.course.id}`, row);
    return rows;
  }

  async function list(node: TreeNode | undefined): Promise<TreeNode[]> {
    const rows = await rowsUnder(node);
    if (node) for (const row of rows) row.parent = node;
    return rows;
  }

  async function rowsUnder(node: TreeNode | undefined): Promise<TreeNode[]> {
    if (!node) {
      const site = sites.active();
      if (!site) return [message("add-site", "Add a site", id("addSite"))];
      if (!(await tokens.get(site))?.userName)
        return fixedSite
          ? []
          : [message(`site:${site}:sign-in`, "Sign in", id("signIn"))];
      const rootId = `site:${site}`;
      try {
        const list = await courseList(site);
        if (list.length === 0)
          return [
            message(
              `${rootId}:none`,
              "No courses yet. Find one on the website.",
              "vscode.open",
              [site],
            ),
          ];
        const item = await last?.(site).catch(() => undefined);
        here = item && {
          site,
          courseId: item.courseId,
          lessonId: item.lessonId,
        };
        const rows = courseRowsFor(site, list, item?.courseId);
        // Handed over, not read again: offline the list is not remembered.
        const only = list.length === 1 ? list[0]!.id : undefined;
        const next = await continueRow?.(site, only).catch(() => undefined);
        return next
          ? [
              {
                kind: "message",
                id: `${rootId}:continue`,
                label: `${next.start ? "Start" : "Continue"}: ${next.title}`,
                command: id("continue"),
                icon: "debug-continue",
              },
              ...rows,
            ]
          : rows;
      } catch (error) {
        return [
          failure(
            `${rootId}:error`,
            error,
            "You do not have access to these courses.",
          ),
        ];
      }
    }
    switch (node.kind) {
      case "others":
        return node.courses;
      case "course": {
        try {
          const read = await outline(node.site, node.course.id);
          return read.sections.map((section) => ({
            kind: "section",
            id: `${node.id}/s:${section.id}`,
            site: node.site,
            courseId: node.course.id,
            section,
          }));
        } catch (error) {
          return [
            failure(
              `${node.id}:error`,
              error,
              "You are not enrolled in this course.",
            ),
          ];
        }
      }
      case "section":
        return node.section.lessons.map((lesson) => ({
          kind: "lesson",
          id: `${node.id}/l:${lesson.id}`,
          site: node.site,
          courseId: node.courseId,
          lesson,
        }));
      case "lesson": {
        const kids: TreeNode[] = [];
        const base = {
          site: node.site,
          courseId: node.courseId,
          lesson: node.lesson,
        } as const;
        if (node.lesson.hasNotes)
          kids.push({
            kind: "child",
            id: `${node.id}/notes`,
            child: "notes",
            ...base,
          });
        if (node.lesson.quizAssignmentId)
          kids.push({
            kind: "child",
            id: `${node.id}/quiz`,
            child: "quiz",
            ...base,
          });
        if (!node.lesson.locked)
          for (const lab of node.lesson.labs ?? [])
            kids.push({
              kind: "lab",
              id: `${node.id}/lab:${lab.assignmentId}`,
              lab,
              // One small log read per local lab that is not done yet.
              started:
                !lab.done && isLocalLab(lab) && started
                  ? await Promise.resolve(
                      started(node.site, lab.assignmentId),
                    ).catch(() => false)
                  : undefined,
              ...base,
            });
        return kids;
      }
      default:
        return [];
    }
  }

  /**
   * The row of what was opened last, or its lesson when the row is gone. Walked
   * through the same lists the view draws, so ids and parents are the same.
   */
  async function lastRow(): Promise<TreeNode | undefined> {
    const site = sites.active();
    if (!site || !(await tokens.get(site))?.userName) return undefined;
    const account = await who?.(site);
    const item = await last?.(site);
    if (!item) return undefined;
    const under = async (
      parent: TreeNode | undefined,
      match: (row: TreeNode) => boolean,
    ) => parent && (await list(parent)).find(match);
    const course = courseRowsFor(
      site,
      await courseList(site),
      item.courseId,
    ).find((n) => n.kind === "course" && n.course.id === item.courseId);
    const section = await under(
      course,
      (n) =>
        n.kind === "section" &&
        n.section.lessons.some((l) => l.id === item.lessonId),
    );
    const lesson = await under(
      section,
      (n) => n.kind === "lesson" && n.lesson.id === item.lessonId,
    );
    const row = await under(lesson, (n) =>
      item.kind === "lab"
        ? n.kind === "lab" && n.lab.assignmentId === item.assignmentId
        : n.kind === "child" && n.child === item.kind,
    );
    // The account may have changed meanwhile: its place is not for the next one.
    if ((await who?.(site)) !== account) return undefined;
    return row ?? lesson;
  }

  function describe(node: TreeNode): NodeView {
    switch (node.kind) {
      case "message":
        return {
          id: node.id,
          label: node.label,
          icon: node.icon ? { id: node.icon } : undefined,
          collapsible: "none",
          command: node.command
            ? { command: node.command, title: node.label, arguments: node.args }
            : undefined,
        };
      case "course": {
        const key = `${node.site}|${node.course.id}`;
        const known = progressByCourse.get(key) ?? node.course.progress;
        const count = known?.total ? known : undefined;
        return {
          id: node.id,
          label: node.course.title,
          description: count && percentOf(count),
          tooltip:
            count &&
            `${node.course.title}: ${count.done} of ${count.total} ${count.total === 1 ? "lesson" : "lessons"} done`,
          collapsible: node.current ? "expanded" : "collapsed",
          // Only a course known to have labs gets the Set up button.
          contextValue: hasLabsByCourse.get(key) ? "course-labs" : "course",
        };
      }
      case "others":
        return {
          id: node.id,
          label: "My other courses",
          description: String(node.courses.length),
          collapsible: "collapsed",
        };
      case "section": {
        const note = sectionNote?.(node.site, node.section.id);
        const { done, total } = countOf(node.section.lessons);
        const progress = `${done}/${total}${total && done === total ? " \u2713" : ""}`;
        const failed = sectionFailed?.(node.site, node.section.id) ?? [];
        return {
          tooltip: failed.length
            ? `${node.section.title}. Could not download: ${failed.join(", ")}`
            : undefined,
          id: node.id,
          label: node.section.title,
          description: note ? `${progress} · ${note}` : progress,
          collapsible: "collapsed",
          contextValue: "section",
        };
      }
      case "lesson": {
        const { lesson } = node;
        const hasKids =
          lesson.hasNotes ||
          lesson.quizAssignmentId !== null ||
          (!lesson.locked && (lesson.labs?.length ?? 0) > 0);
        const view: NodeView = {
          id: node.id,
          label: lesson.title,
          icon: lesson.locked
            ? { id: "lock", color: "disabledForeground" }
            : lesson.done
              ? { id: "pass-filled", color: "testing.iconPassed" }
              : { id: "circle-large-outline", color: "descriptionForeground" },
          collapsible: hasKids ? "collapsed" : "none",
        };
        if (lesson.locked) {
          view.description = "Locked";
          const text = lockMessage(lesson.lockReason);
          view.tooltip = `${lesson.title}. ${text}`;
          view.command = {
            command: id("lockedInfo"),
            title: "Locked",
            arguments: [text],
          };
        } else if (
          here?.lessonId === lesson.id &&
          here.courseId === node.courseId &&
          here.site === node.site
        ) {
          view.description = "You are here";
          // Without a tooltip the row would show this address.
          view.tooltip = `You are here: ${lesson.title}`;
          view.resourceUri = `${HERE_SCHEME}:/${lesson.id}`;
        }
        return view;
      }
      case "child": {
        const { lesson } = node;
        const label = node.child === "notes" ? "Notes" : "Quiz";
        const icon =
          node.child === "notes"
            ? { id: "book", color: "charts.orange" }
            : { id: "lightbulb", color: "charts.yellow" };
        if (lesson.locked) {
          return {
            id: node.id,
            label,
            icon,
            collapsible: "none",
            command: {
              command: id("lockedInfo"),
              title: "Locked",
              arguments: [lockMessage(lesson.lockReason)],
            },
          };
        }
        const args: OpenArgs = {
          site: node.site,
          courseId: node.courseId,
          lessonId: lesson.id,
          kind: node.child,
        };
        if (node.child === "quiz" && lesson.quizAssignmentId)
          args.quizAssignmentId = lesson.quizAssignmentId;
        return {
          id: node.id,
          label,
          icon,
          collapsible: "none",
          command: { command: id("open"), title: "Open", arguments: [args] },
        };
      }
      case "lab": {
        const { lab } = node;
        const local = isLocalLab(lab);
        const command = local
          ? {
              command: id("openLab"),
              title: "Open lab",
              arguments: [labArgsOf(node)],
            }
          : {
              command: id("open"),
              title: "Open",
              arguments: [
                {
                  site: node.site,
                  courseId: node.courseId,
                  lessonId: node.lesson.id,
                  kind: "online-lab",
                  assignmentId: lab.assignmentId,
                } satisfies OpenArgs,
              ],
            };
        return {
          id: node.id,
          label: lab.title,
          description: local ? undefined : "Online",
          // The one status mark: done, started, or not started.
          icon: lab.done
            ? { id: "pass-filled", color: "testing.iconPassed" }
            : { id: "beaker", color: node.started ? "focusBorder" : undefined },
          resourceUri: local
            ? `${LAB_SCHEME}:/${lab.assignmentId}?done=${lab.done ? 1 : 0}`
            : undefined,
          collapsible: "none",
          contextValue: local ? "lab" : undefined,
          command,
        };
      }
    }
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

  return {
    outline,
    cachedOutline,
    children,
    lastRow,
    describe,
    /** The signed-in account's courses. */
    courses: courseList,
    /** For a click: the course id when the learner has exactly one; reads the list if it is not remembered. */
    async onlyCourse(site: string): Promise<string | undefined> {
      const list = await courseList(site);
      return list.length === 1 ? list[0]!.id : undefined;
    },
    /** Shown beside the view's title: who is signed in, and on which site when the build opens any site. */
    async viewDescription(): Promise<string | undefined> {
      const site = sites.active();
      const name = site && (await tokens.get(site))?.userName;
      if (!site || !name) return undefined;
      return FLAVOUR.fixedSite === null
        ? `${name} on ${new URL(site).host}`
        : name;
    },
    /** Read one course's outline again (the live stream calls this), or everything when no id is given. */
    refresh(courseId?: string): void {
      refreshedAt = ++asks;
      if (courseId) {
        for (const reads of [outlines, outlineReads])
          for (const key of reads.keys())
            if (key.endsWith(`|${courseId}`)) reads.delete(key);
        // A closed row or a hidden view reads no outline: the list brings the newer numbers.
        courses.clear();
        listReads.clear();
      } else {
        outlines.clear();
        outlineReads.clear();
        courses.clear();
        listReads.clear();
        here = undefined;
        // The account may have changed: the next one starts with its own counts.
        progressByCourse.clear();
        countedAt.clear();
        hasLabsByCourse.clear();
      }
      for (const listener of listeners) listener();
    },
    /** Draw the rows again without reading anything (a lab's started mark changed). */
    redraw(): void {
      for (const listener of listeners) listener();
    },
    onDidChange(listener: (node?: TreeNode) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type TreeModel = ReturnType<typeof createTreeModel>;
