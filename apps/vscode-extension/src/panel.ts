import {
  editorEmbedCodeResponseSchema,
  editorOutlineSchema,
  type EditorOutline,
  type EditorReadLabFilesResult,
} from "@veolms/contracts";
import type { z } from "zod";

import { ApiError } from "./api.ts";
import { FLAVOUR } from "./flavour.ts";
import { createBridgeHost, type PlatformInfo } from "./bridge-host.ts";
import { LabFilesError } from "./lab-read.ts";
import type { LessonFolder } from "./open-file.ts";
import { renderMessageHtml, renderPanelHtml } from "./panel-html.ts";
import {
  isLocalLab,
  lockMessage,
  type LabArgs,
  type OpenArgs,
} from "./tree-model.ts";

/** The part of an editor webview panel the controller needs (the real one is in panel-view.ts). */
export interface PanelView {
  /** Show this page in the one VeoLMS panel, revealed beside the active editor. */
  show(html: string, title: string): void;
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
  /** A plain notice (a toast), for a lesson that cannot be opened. */
  showInfo(message: string): void;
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
  const lecture = /^\d+$/.test(lessonSlug)
    ? `lecture-${lessonSlug}`
    : lessonSlug;
  return `/learn/${encodeURIComponent(courseSlug)}/${encodeURIComponent(lecture)}?view=${kind}`;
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

type Resolved =
  | {
      ok: true;
      folder: LessonFolder;
      title: string;
      pagePath: string;
      /** Set for a Run tests page: the one lab it may read. */
      assignmentId?: string;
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
  const lesson = outline.sections
    .flatMap((section) => section.lessons)
    .find((candidate) => candidate.id === args.lessonId);
  if (!lesson)
    return { ok: false, message: "This lesson is no longer in the course." };
  if (lesson.locked)
    return { ok: false, message: lockMessage(lesson.lockReason) };
  if (args.kind === "online-lab" || args.kind === "lab-run") {
    const lab = lesson.labs?.find((l) => l.assignmentId === args.assignmentId);
    if (!lab)
      return { ok: false, message: "This lab is no longer in the course." };
    if (args.kind === "lab-run") {
      if (!isLocalLab(lab))
        return { ok: false, message: "This lab runs online only." };
      return {
        ok: true,
        folder: {
          site,
          courseSlug: outline.course.slug,
          lessonSlug: lesson.slug,
        },
        title: `${lab.title} · Run tests`,
        pagePath: `/editor/lab-run?assignment=${encodeURIComponent(lab.assignmentId)}`,
        assignmentId: lab.assignmentId,
      };
    }
    return {
      ok: true,
      folder: {
        site,
        courseSlug: outline.course.slug,
        lessonSlug: lesson.slug,
      },
      title: lab.title,
      pagePath: `/practice/${encodeURIComponent(outline.course.slug)}/${encodeURIComponent(lab.assignmentId)}`,
    };
  }
  if (args.kind === "notes" && !lesson.hasNotes)
    return { ok: false, message: "This lesson has no notes." };
  if (args.kind === "quiz" && lesson.quizAssignmentId === null)
    return { ok: false, message: "This lesson has no quiz." };
  return {
    ok: true,
    folder: {
      site,
      courseSlug: outline.course.slug,
      lessonSlug: lesson.slug,
    },
    title: `${lesson.title} · ${args.kind === "notes" ? "Notes" : "Quiz"}`,
    pagePath: lessonPagePath(outline.course.slug, lesson.slug, args.kind),
  };
}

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

  function ensureView(): PanelView {
    if (view) return view;
    const created = deps.createView();
    created.onMessage((message) => void fromPage(message));
    created.onDidDispose(() => {
      view = undefined;
      bridge = undefined;
      folder = undefined;
      labId = undefined;
      labArgs = undefined;
    });
    view = created;
    return created;
  }

  async function fromPage(message: unknown): Promise<void> {
    if (
      typeof message !== "object" ||
      message === null ||
      (message as { kind?: unknown }).kind !== "page" ||
      typeof (message as { data?: unknown }).data !== "string"
    )
      return;
    const host = bridge;
    const reply = await host?.handle((message as { data: string }).data);
    if (reply !== undefined && host === bridge)
      view?.post({ kind: "toPage", data: reply });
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
      ensureView().show(
        renderPanelHtml({
          nonce: deps.nonce(),
          site: request.site,
          address: embedAddress(request.site, code, lesson.pagePath, apiBase),
        }),
        lesson.title,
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
