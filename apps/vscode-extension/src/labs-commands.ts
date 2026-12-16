import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { writeFile } from "node:fs/promises";

import * as vscode from "vscode";

import type { Api } from "./api.ts";
import { FLAVOUR } from "./flavour.ts";
import { courseFolder, labLocations } from "./lab-layout.ts";
import type { createLabSetup } from "./lab-setup.ts";
import { readLabState } from "./lab-state.ts";
import { createLabSync } from "./lab-sync.ts";
import { createKnownLabFolders } from "./known-folders.ts";
import { OpenFileError, placeFile } from "./local-fs.ts";
import { checkRelativePath } from "./open-file.ts";
import type { PendingSetup } from "./pending-setup.ts";
import {
  hasLabs,
  labArgsOf,
  type LabArgs,
  type TreeModel,
  type TreeNode,
} from "./tree-model.ts";

export interface LabsDeps {
  api: Pick<Api, "get" | "put">;
  /** The site the learner is on, when there is one and they are signed in to it. */
  signedInSite(): Promise<string | undefined>;
  model: Pick<TreeModel, "outline">;
  setup: ReturnType<typeof createLabSetup>;
  pending: {
    set(action: PendingSetup, folder: string): Promise<void>;
    take(workspaceFolders: string[]): PendingSetup | undefined;
  };
  workspaceState: vscode.Memento;
  showInfo(message: string): void;
  showError(message: string): void;
  log(line: string): void;
}

const NO_LAB = "This lab is no longer in the course.";

/** A menu button hands over the tree row; a click hands over the arguments. */
type LabRow = Extract<TreeNode, { kind: "lab" }>;
const toLabArgs = (arg: LabArgs | LabRow): LabArgs =>
  "lab" in arg ? labArgsOf(arg) : arg;

/** The editor's side of local labs: where they go, and the commands that make them. */
export function createLabs(deps: LabsDeps) {
  const { model, setup, pending, workspaceState, showInfo, showError } = deps;
  const known = createKnownLabFolders();
  const folderPaths = () =>
    (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
  const scanned = known.scan(folderPaths()).catch(() => undefined);

  const sync = createLabSync({
    api: deps.api,
    now: Date.now,
    timers: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
    },
    ask: (message, choices) =>
      Promise.resolve(
        vscode.window.showWarningMessage(message, { modal: true }, ...choices),
      ),
    compare: async (folder, pairs) => {
      const state = await readLabState(folder);
      if (!state) return;
      const base = join(
        tmpdir(),
        `${FLAVOUR.name}-compare`,
        state.assignmentId,
      );
      for (const { path, online } of pairs) {
        const file = await placeFile(base, checkRelativePath(path));
        await writeFile(file, online, "utf8");
        await vscode.commands.executeCommand(
          "vscode.diff",
          vscode.Uri.file(file),
          vscode.Uri.file(join(folder, path)),
          `${path}: online <-> local`,
        );
      }
    },
    showError,
  });
  const logSyncError = (error: unknown) =>
    deps.log(
      `[${new Date().toISOString()}] labs: sync failed — ${(error as Error).message}`,
    );

  // One set-up at a time: two would race for the same free folder.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = chain.then(work, work);
    chain = run.catch(() => undefined);
    return run;
  };

  const fail = (error: unknown) =>
    showError(
      error instanceof OpenFileError
        ? error.message
        : "The lab could not be set up. Check your connection, then try again.",
    );

  /** The folder labs go in; with none open, offers Open Folder… and carries on after the reload. */
  async function pickRoot(
    site: string,
    courseId: string,
    action: PendingSetup,
  ): Promise<string | undefined> {
    const paths = folderPaths();
    if (paths.length === 0) {
      const choice = await vscode.window.showInformationMessage(
        `Open a folder for your ${FLAVOUR.displayName} practice`,
        "Open Folder…",
      );
      if (!choice) return undefined;
      const [picked] =
        (await vscode.window.showOpenDialog({
          canSelectFolders: true,
          canSelectFiles: false,
          canSelectMany: false,
          openLabel: "Open Folder",
        })) ?? [];
      // Cancel saves nothing: another window must not pick the request up.
      if (!picked) return undefined;
      await pending.set(action, picked.fsPath);
      await vscode.commands.executeCommand("vscode.openFolder", picked);
      return undefined;
    }
    if (paths.length === 1) return paths[0];
    const key = `root:${site}|${courseId}`;
    const remembered = workspaceState.get<string>(key);
    if (remembered && paths.includes(remembered)) return remembered;
    const picked = await vscode.window.showQuickPick(paths, {
      title: "Which folder should the labs go in?",
    });
    if (picked) await workspaceState.update(key, picked);
    return picked;
  }

  async function setupCourseOf(site: string, courseId: string): Promise<void> {
    try {
      const outline = await model.outline(site, courseId);
      if (!hasLabs(outline))
        return showInfo("This course has no labs to set up here.");
      const root = await pickRoot(site, courseId, {
        kind: "course",
        site,
        courseId,
      });
      if (!root) return;
      const { labs, skipped } = await serial(() =>
        setup.setupCourse(site, root, outline),
      );
      await workspaceState.update(`setup:${site}|${courseId}`, root);
      await known.scan([root]);
      showInfo(
        `Set up ${labs} ${labs === 1 ? "lab" : "labs"} in ${join(root, courseFolder(outline.course))}` +
          (skipped.length ? `. Skipped: ${skipped.join(", ")}` : ""),
      );
    } catch (error) {
      fail(error);
    }
  }

  async function openLab(arg: LabArgs | LabRow): Promise<void> {
    const args = toLabArgs(arg);
    try {
      const outline = await model.outline(args.site, args.courseId);
      const location = labLocations(outline).get(args.assignmentId);
      if (!location) return showInfo(NO_LAB);
      const root = await pickRoot(args.site, args.courseId, {
        kind: "lab",
        ...args,
      });
      if (!root) return;
      const { entryFile, folder, skipped } = await serial(() =>
        setup.ensureLab(args.site, root, location),
      );
      known.add(folder);
      if (skipped.length) showInfo(`Skipped: ${skipped.join(", ")}`);
      // Newer online code is pulled (or asked about) before the file opens.
      await sync.check(folder, { wait: true }).catch(logSyncError);
      await vscode.window.showTextDocument(vscode.Uri.file(entryFile));
    } catch (error) {
      fail(error);
    }
  }

  return {
    setupCourse: (node: TreeNode) =>
      node.kind === "course"
        ? setupCourseOf(node.site, node.course.id)
        : Promise.resolve(),
    openLab,
    /** A learner's progress can unlock lessons: give a set-up course the new labs. */
    async topUp(site: string, courseId: string): Promise<void> {
      const root = workspaceState.get<string>(`setup:${site}|${courseId}`);
      if (!root || !folderPaths().includes(root)) return;
      try {
        const outline = await model.outline(site, courseId);
        if (!hasLabs(outline)) return;
        for (const location of labLocations(outline).values())
          known.add(
            (await serial(() => setup.ensureLab(site, root, location))).folder,
          );
      } catch (error) {
        deps.log(
          `[${new Date().toISOString()}] labs: top-up failed — ${(error as Error).message}`,
        );
      }
    },
    registerFolder: known.add,
    /** Every known lab folder of the signed-in site, brought in line with its online draft. */
    async syncAll(): Promise<void> {
      const site = await deps.signedInSite();
      if (!site) return;
      await scanned;
      for (const folder of known.list()) {
        if ((await readLabState(folder))?.site !== site) continue;
        await sync.check(folder, { wait: true }).catch(logSyncError);
      }
    },
    /** A file was saved: if it is in a lab folder, that folder uploads after a quiet moment. */
    saved(file: string): void {
      const folder = known.list().find((f) => {
        const from = relative(f, file);
        return from !== "" && !from.startsWith("..") && !isAbsolute(from);
      });
      if (folder) sync.markDirty(folder);
    },
    /** After the window reloaded onto a folder: do what the learner asked for. */
    async resume(): Promise<void> {
      if (folderPaths().length === 0) return;
      const action = pending.take(folderPaths());
      if (!action) return;
      if (action.kind === "course")
        await setupCourseOf(action.site, action.courseId);
      else {
        const { site, courseId, lessonId, assignmentId } = action;
        await openLab({ site, courseId, lessonId, assignmentId });
      }
    },
    dispose: () => sync.dispose(),
  };
}
