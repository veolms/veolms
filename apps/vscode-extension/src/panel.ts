import {
  editorEmbedCodeResponseSchema,
  editorOutlineSchema,
  type EditorOutline,
  type EditorOutlineLab,
  type EditorReadLabFilesResult,
} from "@veolms/contracts";
import type { z } from "zod";

import { ApiError } from "./api.ts";
import { FLAVOUR } from "./flavour.ts";
import { createBridgeHost, type PlatformInfo } from "./bridge-host.ts";
import { LabFilesError } from "./lab-read.ts";
import type { LabResults } from "./lab-results.ts";
import type { LessonFolder } from "./open-file.ts";
import { renderChrome, type ChromeData } from "./panel-chrome.ts";
import { renderMessageHtml, renderPanelHtml } from "./panel-html.ts";
import {
  isLocalLab,
  lockMessage,
  type LabArgs,
  type OpenArgs,
} from "./tree-model.ts";

/** Which tile the panel's tab shows: the part being shown. */
export type PanelIcon = "notes" | "quiz" | "practice" | "web";

/** The part of an editor webview panel the controller needs (the real one is in panel-view.ts). */
export interface PanelView {
  /** Show this page in the one VeoLMS panel, revealed beside the active editor. */
  show(html: string, title: string, icon?: PanelIcon): void;
  /** Send to the webview script. */
  post(message: unknown): void;
  onMessage(listener: (message: unknown) => void): void;
  onDidDispose(listener: () => void): void;
}

export interface PanelDeps {
  api: {
    /** Where the site's API is. */
    apiBase(site: string): Promise<string>;
    get<S extends z.ZodType>(
      site: string,
      path: string,
      schema: S,
    ): Promise<z.infer<S>>;
    post<S extends z.ZodType>(
      site: string,
      path: string,
      schema: S,
    ): Promise<z.infer<S>>;
  };
  createView(): PanelView;
  nonce(): string;
  platform(): PlatformInfo;
  openFile(
    folder: LessonFolder,
    path: unknown,
    content: unknown,
  ): Promise<void>;
  /** The local files of a lab the Run tests page was opened for. */
  readLabFiles(assignmentId: string): Promise<EditorReadLabFilesResult>;
  /** A check result the opened lab's page reported (its checks passed and total). */
  reportLabResult(args: LabArgs, passed: number, total: number): void;
  /** Run the opened lab in a terminal. */
  runLab(args: LabArgs): Promise<void>;
  /** The check results the lab pages reported; the frame shows them. */
  labResults: Pick<LabResults, "get" | "onChange">;
  /** A local lab from the lesson's tabs: its files, then its page. */
  openLab(args: LabArgs): Promise<void>;
  /** A lesson's notes or quiz from the lesson's tabs: opened inside VS Code, never as a website page. */
  openNative(args: OpenArgs): Promise<void>;
  /** Open an address of the site in the learner's browser. */
  openSite(url: string): void;
  /** A plain notice (a toast), for a lesson that cannot be opened. */
  showInfo(message: string): void;
  /** Told of each outline the site answered with, as the course list's is. */
  loaded?(outline: EditorOutline): void;
}

/**
 * The page of a lesson's notes or quiz on the website: the address the player
 * itself uses (`/learn/<course>/lecture-<number>?view=notes|quiz`). Built only
 * from the outline's slugs; the outline gives a lesson as its number.
 */
export function lessonPagePath(
  courseSlug: string,
  lessonSlug: string,
  kind: "notes" | "quiz",
): string {
  return `${lessonSitePath(courseSlug, lessonSlug)}?view=${kind}`;
}

/** The lesson's own page on the site (the video and the discussion). */
export function lessonSitePath(courseSlug: string, lessonSlug: string): string {
  const lecture = /^\d+$/.test(lessonSlug)
    ? `lecture-${lessonSlug}`
    : lessonSlug;
  return `/learn/${encodeURIComponent(courseSlug)}/${encodeURIComponent(lecture)}`;
}

/**
 * What the panel's frame loads: the site's API signs the frame in with the
 * one-time code, then sends it to the site's `/editor/frame`, the one address
 * that is allowed to be framed, which moves on to the page. `apiBase` is where
 * the site published its API; a site without one is taken to serve it at `/v1`.
 */
export function embedAddress(
  site: string,
  code: string,
  pagePath: string,
  apiBase: string = `${site}/v1`,
): string {
  const frame = `/editor/frame?embed=editor&next=${encodeURIComponent(pagePath)}`;
  return `${apiBase}/auth/editor/embed?code=${encodeURIComponent(code)}&next=${encodeURIComponent(frame)}`;
}

/** The part a page shows. */
type Part = "notes" | "quiz" | { lab: EditorOutlineLab };

type OutlineLesson = EditorOutline["sections"][number]["lessons"][number];

type Resolved =
  | {
      ok: true;
      folder: LessonFolder;
      /** The lesson's title: the panel tab's. */
      title: string;
      pagePath: string;
      /** Set for a Run tests page: the one lab it may read. */
      assignmentId?: string;
      sectionTitle: string;
      lesson: OutlineLesson;
      /** The part being shown. */
      part: Part;
    }
  | { ok: false; message: string };

/** Find the lesson in the outline and decide whether it may be opened. */
function resolveLesson(
  site: string,
  outline: EditorOutline,
  args: OpenArgs,
): Resolved {
  if (
    args.kind !== "notes" &&
    args.kind !== "quiz" &&
    args.kind !== "online-lab" &&
    args.kind !== "lab-run"
  )
    return {
      ok: false,
      message: "This page is not one the extension can open.",
    };
  const section = outline.sections.find((s) =>
    s.lessons.some((candidate) => candidate.id === args.lessonId),
  );
  const lesson = section?.lessons.find(
    (candidate) => candidate.id === args.lessonId,
  );
  if (!section || !lesson)
    return { ok: false, message: "This lesson is no longer in the course." };
  if (lesson.locked)
    return { ok: false, message: lockMessage(lesson.lockReason) };
  const common = {
    ok: true as const,
    folder: {
      site,
      courseSlug: outline.course.slug,
      lessonSlug: lesson.slug,
    },
    title: lesson.title,
    sectionTitle: section.title,
    lesson,
  };
  if (args.kind === "online-lab" || args.kind === "lab-run") {
    const lab = lesson.labs?.find((l) => l.assignmentId === args.assignmentId);
    if (!lab)
      return { ok: false, message: "This lab is no longer in the course." };
    if (args.kind === "lab-run") {
      if (!isLocalLab(lab))
        return { ok: false, message: "This lab runs online only." };
      return {
        ...common,
        pagePath: `/editor/lab-run?assignment=${encodeURIComponent(lab.assignmentId)}`,
        assignmentId: lab.assignmentId,
        part: { lab },
      };
    }
    return {
      ...common,
      pagePath: `/practice/${encodeURIComponent(outline.course.slug)}/${encodeURIComponent(lab.assignmentId)}`,
      part: { lab },
    };
  }
  if (args.kind === "notes" && !lesson.hasNotes)
    return { ok: false, message: "This lesson has no notes." };
  if (args.kind === "quiz" && lesson.quizAssignmentId === null)
    return { ok: false, message: "This lesson has no quiz." };
  return {
    ...common,
    pagePath: lessonPagePath(outline.course.slug, lesson.slug, args.kind),
    part: args.kind,
  };
}

/** What a tab opens: the lesson's parts in order, notes, quiz, then the labs. */
type PartTarget =
  | { kind: "notes" | "quiz" }
  | { kind: "online-lab"; assignmentId: string }
  | { kind: "local-lab"; assignmentId: string };

const checks = (n: number) => `${n} ${n === 1 ? "check" : "checks"} failing`;

/** The frame's data for a lesson part, with the targets its tabs open. */
function chromeFor(
  outline: EditorOutline,
  lesson: Extract<Resolved, { ok: true }>,
  results: Pick<LabResults, "get">,
  host: string,
): { chrome: ChromeData; targets: PartTarget[] } {
  type Tab = ChromeData["parts"][number];
  const tabs: { tab: Tab; target: PartTarget }[] = [];
  const current = lesson.part;
  const labState = (lab: EditorOutlineLab) => {
    const result = isLocalLab(lab) ? results.get(lab.assignmentId) : undefined;
    const failing = result ? result.total - result.passed : 0;
    if (failing > 0) return { icon: "fail", text: checks(failing) } as const;
    if (result || lab.done) return { icon: "pass", text: "Passed" } as const;
    return { icon: "none", text: "Not started" } as const;
  };
  if (lesson.lesson.hasNotes)
    tabs.push({
      tab: { kind: "notes", label: "Notes", current: current === "notes" },
      target: { kind: "notes" },
    });
  if (lesson.lesson.quizAssignmentId !== null)
    tabs.push({
      tab: { kind: "quiz", label: "Quiz", current: current === "quiz" },
      target: { kind: "quiz" },
    });
  for (const lab of lesson.lesson.labs ?? []) {
    const local = isLocalLab(lab);
    const state = labState(lab);
    tabs.push({
      tab: {
        kind: local ? "lab" : "web",
        label: lab.title,
        current:
          typeof current === "object" &&
          current.lab.assignmentId === lab.assignmentId,
        mark: state.icon === "none" ? undefined : state.icon,
      },
      target: {
        kind: local ? "local-lab" : "online-lab",
        assignmentId: lab.assignmentId,
      },
    });
  }
  const header: ChromeData["header"] =
    typeof current === "object"
      ? {
          kind: isLocalLab(current.lab) ? "lab" : "web",
          title: current.lab.title,
          state: labState(current.lab),
        }
      : {
          kind: current,
          title: current === "notes" ? "Notes" : "Quiz",
        };
  const shown = tabs.length >= 2;
  return {
    chrome: {
      crumbs: [outline.course.title, lesson.sectionTitle, lesson.title],
      parts: shown ? tabs.map((t) => t.tab) : [],
      header,
      footer: {
        text: `Watch the video and join the discussion on ${host}`,
      },
    },
    // A tab the panel never drew opens nothing.
    targets: shown ? tabs.map((t) => t.target) : [],
  };
}

const iconOf = (part: Part): PanelIcon =>
  typeof part === "string" ? part : isLocalLab(part.lab) ? "practice" : "web";

/** The one reusable VeoLMS panel: opens a lesson's notes or quiz and answers its page. */
export function createPanel(deps: PanelDeps) {
  let view: PanelView | undefined;
  let bridge: ReturnType<typeof createBridgeHost> | undefined;
  let folder: LessonFolder | undefined;
  /** The lab a Run tests page was opened for: the only one it may read. */
  let labId: string | undefined;
  /** The lab a Run tests page was opened for, with where it lives. */
  let labArgs: LabArgs | undefined;
  let lastArgs: OpenArgs | undefined;
  let latest = 0;
  /** What the frame drew: the lesson, what its tabs open (as sent), the lesson's page on the site. */
  let frame:
    { lesson: OpenArgs; targets: PartTarget[]; siteUrl: string } | undefined;
  /** Draws the frame again, e.g. after a lab result. */
  let redraw: (() => void) | undefined;

  function ensureView(): PanelView {
    if (view) return view;
    const created = deps.createView();
    created.onMessage((message) => void fromView(message));
    const stopResults = deps.labResults.onChange(() => redraw?.());
    created.onDidDispose(() => {
      stopResults();
      view = undefined;
      bridge = undefined;
      folder = undefined;
      labId = undefined;
      labArgs = undefined;
      forget();
    });
    view = created;
    return created;
  }

  /** The frame has nothing to draw or open. */
  function forget(): void {
    frame = undefined;
    redraw = undefined;
  }

  /** What the webview says: the page's bridge messages, a tab, the footer link. Anything else is dropped. */
  async function fromView(message: unknown): Promise<void> {
    if (typeof message !== "object" || message === null) return;
    const { kind, data, index } = message as {
      kind?: unknown;
      data?: unknown;
      index?: unknown;
    };
    if (kind === "page" && typeof data === "string") {
      const host = bridge;
      const reply = await host?.handle(data);
      if (reply !== undefined && host === bridge)
        view?.post({ kind: "toPage", data: reply });
    } else if (kind === "openPart") {
      // Only a tab the frame drew.
      if (typeof index !== "number" || !Number.isInteger(index)) return;
      const target = frame?.targets[index];
      if (frame && target) await openPart(target, frame.lesson);
    } else if (kind === "openSite" && frame) {
      deps.openSite(frame.siteUrl);
    }
  }

  async function openPart(target: PartTarget, from: OpenArgs): Promise<void> {
    const where = {
      site: from.site,
      courseId: from.courseId,
      lessonId: from.lessonId,
    };
    if (target.kind === "local-lab")
      return deps.openLab({ ...where, assignmentId: target.assignmentId });
    if (target.kind === "online-lab")
      return open({
        ...where,
        kind: "online-lab",
        assignmentId: target.assignmentId,
      });
    return deps.openNative({ ...where, kind: target.kind });
  }

  /** The page may speak only for the lab it was opened for. */
  function openedLab(assignmentId: string): LabArgs {
    if (
      labArgs === undefined ||
      assignmentId.toLowerCase() !== labArgs.assignmentId.toLowerCase()
    )
      throw new LabFilesError("This page was not opened for that lab.");
    return labArgs;
  }

  function showMessage(message: string): void {
    bridge = undefined;
    folder = undefined;
    labId = undefined;
    labArgs = undefined;
    forget();
    ensureView().show(
      renderMessageHtml({ nonce: deps.nonce(), message }),
      FLAVOUR.displayName,
    );
  }

  /** Open a lesson's notes or quiz. The page comes from the outline, never from `args`. */
  async function open(args: OpenArgs): Promise<void> {
    const mine = ++latest;
    const request: OpenArgs = {
      site: args.site,
      courseId: args.courseId,
      lessonId: args.lessonId,
      kind: args.kind,
      assignmentId: args.assignmentId,
    };
    lastArgs = request;
    try {
      const outline = await deps.api.get(
        request.site,
        `/editor/courses/${encodeURIComponent(request.courseId)}/outline`,
        editorOutlineSchema,
      );
      deps.loaded?.(outline);
      if (mine !== latest) return;
      const lesson = resolveLesson(request.site, outline, request);
      if (!lesson.ok) {
        deps.showInfo(lesson.message);
        return;
      }
      const { code } = await deps.api.post(
        request.site,
        "/auth/editor/embed-code",
        editorEmbedCodeResponseSchema,
      );
      const apiBase = await deps.api.apiBase(request.site);
      if (mine !== latest) return;
      folder = lesson.folder;
      labId = lesson.assignmentId;
      labArgs =
        labId === undefined
          ? undefined
          : {
              site: request.site,
              courseId: request.courseId,
              lessonId: request.lessonId,
              assignmentId: labId,
            };
      bridge = createBridgeHost({
        platform: deps.platform,
        openFile: async (path, content) => {
          if (!folder)
            throw new Error(
              `Open a lesson from the ${FLAVOUR.displayName} view first.`,
            );
          await deps.openFile(folder, path, content);
        },
        readLabFiles: async (assignmentId) => {
          if (
            labId === undefined ||
            assignmentId.toLowerCase() !== labId.toLowerCase()
          )
            throw new LabFilesError("This page was not opened for that lab.");
          return deps.readLabFiles(labId);
        },
        labResult: async (assignmentId, passed, total) => {
          deps.reportLabResult(openedLab(assignmentId), passed, total);
        },
        runLab: (assignmentId) => deps.runLab(openedLab(assignmentId)),
      });
      const draw = () =>
        chromeFor(outline, lesson, deps.labResults, new URL(request.site).host);
      const first = draw();
      frame = {
        lesson: request,
        targets: first.targets,
        siteUrl: `${request.site}${lessonSitePath(outline.course.slug, lesson.folder.lessonSlug)}`,
      };
      const shown = ensureView();
      redraw = () =>
        shown.post({ kind: "chrome", html: renderChrome(draw().chrome) });
      shown.show(
        renderPanelHtml({
          nonce: deps.nonce(),
          site: request.site,
          address: embedAddress(request.site, code, lesson.pagePath, apiBase),
          chrome: first.chrome,
        }),
        lesson.title,
        iconOf(lesson.part),
      );
    } catch (error) {
      if (mine !== latest) return;
      showMessage(
        error instanceof ApiError && error.status === 401
          ? `Signed out of ${request.site}. Sign in again from the ${FLAVOUR.displayName} view.`
          : "Could not open this page. Check your connection, then press Reload.",
      );
    }
  }

  return {
    open,
    /** Always through a fresh embed code and the frame address, never the frame's own reload. */
    async reload(): Promise<void> {
      if (!lastArgs) {
        deps.showInfo(
          `Open a lesson from the ${FLAVOUR.displayName} view first.`,
        );
        return;
      }
      await open(lastArgs);
    },
  };
}

export type Panel = ReturnType<typeof createPanel>;
