import { homedir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";

import * as vscode from "vscode";

import { ApiError, wayOut, WrongAccountError, type Api } from "./api.ts";
import type { CheckTerminal } from "./check-terminal.ts";
import { FLAVOUR, id } from "./flavour.ts";
import { courseFolder, labLocations } from "./lab-layout.ts";
import { createLabOpening } from "./lab-open.ts";
import type { LastOpened } from "./last-opened.ts";
import { reason, type createLabSetup } from "./lab-setup.ts";
import { isFor, readLabState } from "./lab-state.ts";
import {
  createLabReader,
  LabFilesError,
  type LabReaderDeps,
} from "./lab-read.ts";
import { createLabSync } from "./lab-sync.ts";
import { createActiveTime } from "./active-time.ts";
import { createKnownLabFolders } from "./known-folders.ts";
import {
  folderOf,
  isRunnable,
  nodeStopped,
  type NodeCheck,
  runCommand,
  showLab,
  UNSAFE_NAME,
} from "./lab-run.ts";
import { OpenFileError } from "./local-fs.ts";
import { prefetchSuite } from "./lab-suite.ts";
import {
  downloadLine,
  downloadSection,
  resumeSection,
  sectionItems,
  type PackResult,
} from "./offline-pack.ts";
import { createRunCheck, freePort, type RunCheckDeps } from "./run-check.ts";
import type { PendingSetup } from "./pending-setup.ts";
import { isFolder, makePracticeFolder } from "./practice-folder.ts";
import { refreshServerHistory } from "./server-history.ts";
import {
  hasLabs,
  type LabArgs,
  type OpenArgs,
  type TreeModel,
} from "./tree-model.ts";

export interface LabsDeps {
  api: Pick<Api, "get" | "put" | "account">;
  /** The site the learner is on, when there is one and they are signed in to it. */
  signedInSite(): Promise<string | undefined>;
  model: Pick<TreeModel, "outline">;
  setup: ReturnType<typeof createLabSetup>;
  pending: {
    lastFolder(): string | undefined;
    set(action: PendingSetup, folder: string): Promise<void>;
    take(workspaceFolders: string[]): PendingSetup | undefined;
  };
  workspaceState: vscode.Memento;
  showInfo(message: string): void;
  showError(message: string): void;
  log(line: string): void;
  /** The logo on the "Run with Node" terminal. */
  terminalIcon: vscode.Uri;
  /** Opens the lab's page beside its files. */
  openRunTests(args: OpenArgs): Promise<void>;
  /** The Node.js that starts a file. */
  nodeFor(file: string): Promise<NodeCheck>;
  /** Where Run with Node goes when that is VS Code's copy: not the checks' terminal, so neither gets in the other's way. */
  fileTerminal: Pick<CheckTerminal, "show" | "clear" | "runProgram">;
  /** What Run needs from outside; the lab's own files come from here. */
  check: Omit<RunCheckDeps, "saveFiles" | "readFiles" | "sync">;
  /** The Lab view turns to this file's lab, together with the editor. */
  turnTo(file: string): Promise<void>;
  /** The lab's file is open: the Lab view comes up for it. */
  labShown(): Promise<void>;
  /** A lab's checks were downloaded on open: the strip can show its task now. */
  suiteReady?(labKey: string): void;
  /** The list marks a lab that is on its way; what it returns takes the mark off. */
  opening(assignmentId: string): () => void;
  /** A lab was opened: remembered so Continue can offer it. */
  opened?(site: string, account: string, item: Omit<LastOpened, "at">): void;
  /** The site added time spent coding to the learner's day. */
  timeCounted?(): void;
  /** The account signed in to the site now. */
  who?(site: string): Promise<string | undefined>;
  /** Keeps a lesson's notes as a saved copy, for offline. */
  saveNotes?(args: {
    site: string;
    courseId: string;
    lessonId: string;
  }): Promise<boolean>;
}

/** Where Compare shows the online text. */
const ONLINE_SCHEME = `${FLAVOUR.name}-online`;
const NO_LAB = "This lab is no longer in the course.";

/** The editor's side of local labs: where they go, and the commands that make them. */
export function createLabs(deps: LabsDeps) {
  const { model, setup, pending, workspaceState, showInfo, showError } = deps;
  const known = createKnownLabFolders();
  const folderPaths = () =>
    (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
  const scanned = known
    .scan(folderPaths())
    .then(() => updateRunnable())
    .catch(() => undefined);

  const onlineText = new Map<string, string>();
  const onlineProvider = vscode.workspace.registerTextDocumentContentProvider(
    ONLINE_SCHEME,
    { provideTextDocumentContent: (uri) => onlineText.get(uri.toString()) },
  );

  const active = createActiveTime(Date.now);
  const worked = (document: vscode.TextDocument) => {
    const folder = folderOf(document.uri.fsPath, known.list());
    if (folder) active.mark(folder);
  };
  const activeListener = vscode.Disposable.from(
    vscode.window.onDidChangeTextEditorSelection((e) =>
      worked(e.textEditor.document),
    ),
    vscode.workspace.onDidChangeTextDocument((e) => worked(e.document)),
  );
  const sync = createLabSync({
    api: deps.api,
    active: { ...active, credited: () => deps.timeCounted?.() },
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
      for (const { path, online } of pairs) {
        // The online text lives in memory: nothing is written outside the opened folder.
        const uri = vscode.Uri.from({
          scheme: ONLINE_SCHEME,
          path: `/${path}`,
          query: state.assignmentId,
        });
        onlineText.set(uri.toString(), online);
        await vscode.commands.executeCommand(
          "vscode.diff",
          uri,
          vscode.Uri.file(join(folder, path)),
          `${path} (online ↔ local)`,
        );
      }
    },
    showError,
    saveTyped: (folder) => saveTyped(folder),
  });
  const logSyncError = (error: unknown) =>
    deps.log(
      `[${new Date().toISOString()}] labs: sync failed — ${(error as Error).message}`,
    );

  const LOOK_AGAIN_MS = 10 * 60_000;
  /** When each folder was last brought in line with its online draft, in this window. */
  const syncedAt = new Map<string, number>();
  const syncNow = async (folder: string, account?: string) => {
    syncedAt.set(folder, Date.now());
    await sync.check(folder, { wait: true, account }).catch(logSyncError);
  };
  /** Code written on the website meanwhile is looked for when a lab comes into view, not on every press. */
  const freshen = (folder: string) => {
    if (Date.now() - (syncedAt.get(folder) ?? 0) > LOOK_AGAIN_MS)
      void syncNow(folder);
  };

  const timeTimer = setInterval(() => {
    for (const folder of active.waiting(60))
      sync.sendTime(folder).catch(logSyncError);
  }, 60_000);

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
        : `The lab could not be set up. ${wayOut(error)}`,
    );

  /** Opening a folder reloads the window: the request is saved first. */
  async function openFolderFor(action: PendingSetup, folder: vscode.Uri) {
    await pending.set(action, folder.fsPath);
    await vscode.commands.executeCommand("vscode.openFolder", folder);
  }

  const openPracticeFolder = async (action: PendingSetup) =>
    openFolderFor(
      action,
      vscode.Uri.file(await makePracticeFolder(homedir(), FLAVOUR.displayName)),
    );

  /** Get started's "Make it for me". */
  async function makeFolder(): Promise<void> {
    if (folderPaths().length > 0)
      return showInfo("You already have a folder open. Your labs go there.");
    const action: PendingSetup = { kind: "start" };
    try {
      await openPracticeFolder(action);
    } catch (error) {
      if (!(error instanceof OpenFileError)) return showError(reason(error));
      const choose = "Choose a folder";
      if (
        (await vscode.window.showErrorMessage(error.message, choose)) === choose
      )
        await chooseFolder(action);
    }
  }

  /** The learner picks the folder; the request carries on after the reload. */
  async function chooseFolder(action: PendingSetup): Promise<void> {
    const [picked] =
      (await vscode.window.showOpenDialog({
        canSelectFolders: true,
        canSelectFiles: false,
        canSelectMany: false,
        openLabel: "Open Folder",
      })) ?? [];
    // Cancel saves nothing: another window must not pick the request up.
    if (picked) await openFolderFor(action, picked);
  }

  /** The folder labs go in; with none open, offers to make or choose one and carries on after the reload. */
  async function pickRoot(
    site: string,
    courseId: string,
    action: PendingSetup,
  ): Promise<string | undefined> {
    const paths = folderPaths();
    if (paths.length === 0) {
      // Asked once: after that, the same folder opens again, unless it is gone.
      const last = pending.lastFolder();
      if (last && (await isFolder(last))) {
        await openFolderFor(action, vscode.Uri.file(last));
        return undefined;
      }
      const make = "Make it for me";
      const choose = "Choose a folder";
      const choice = await vscode.window.showInformationMessage(
        "Your labs need a folder on this computer.",
        // A small notice slides away unread, and the click looks as if it did nothing.
        {
          modal: true,
          detail:
            "VS Code will ask if you trust it. It is your own folder, so choose Yes.",
        },
        make,
        choose,
      );
      if (choice === make) await openPracticeFolder(action);
      if (choice === choose) await chooseFolder(action);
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
      // Hundreds of notes can take a while: show where it is, and let the learner stop.
      const { labs, examples, skipped, stopped } =
        await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: `Setting up ${outline.course.title}…`,
            cancellable: true,
          },
          (progress, token) =>
            serial(() =>
              setup.setupCourse(site, root, outline, {
                report: (message) => progress.report({ message }),
                cancelled: () => token.isCancellationRequested,
              }),
            ),
        );
      await workspaceState.update(`setup:${site}|${courseId}`, root);
      await known.scan([root]);
      updateRunnable();
      if (stopped)
        return showInfo(
          "Setup stopped. Press Set up a course again to finish.",
        );
      showInfo(
        `Set up ${labs} ${labs === 1 ? "lab" : "labs"}` +
          (examples
            ? ` and code examples for ${examples} ${examples === 1 ? "quiz" : "quizzes"}`
            : "") +
          ` in ${join(root, courseFolder(outline.course))}` +
          (skipped.length ? `. Skipped: ${skipped.join(", ")}` : ""),
      );
    } catch (error) {
      fail(error);
    }
  }

  /** Download for offline: a section's labs, checks and notes, and the outline, so the list works without the internet. */
  async function downloadSectionOf(
    site: string,
    courseId: string,
    sectionId: string,
  ): Promise<void> {
    try {
      // The account is captured now, kept through a reload, and asked again before each item.
      const account = await deps.who?.(site);
      if (!account) return showInfo("Sign in to download for offline.");
      // Read again: a lesson locked since the list was drawn is never downloaded.
      // Only from the site: a saved copy would make the result below a guess.
      let outline;
      try {
        outline = await model.outline(site, courseId, true, true);
      } catch (error) {
        if (error instanceof ApiError && error.status === 0)
          return showInfo("Download for offline needs the internet.");
        throw error;
      }
      const items = sectionItems(outline, sectionId);
      if (items.labs.length + items.notes.length === 0)
        return showInfo("This section has no labs or notes to download.");
      const root = await pickRoot(site, courseId, {
        kind: "section",
        site,
        courseId,
        sectionId,
        account,
      });
      if (!root) return;
      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "Downloading for offline…",
          cancellable: true,
        },
        (progress, token) =>
          serial(() =>
            downloadSection(
              {
                ensureLab: async (location) =>
                  known.add(
                    (await setup.ensureLab(site, root, location, account))
                      .folder,
                  ),
                prefetchSuite: (assignmentId) =>
                  prefetchSuite(
                    {
                      api: { get: deps.api.get, account: deps.who },
                      store: deps.check.suites,
                    },
                    site,
                    assignmentId,
                  ),
                sealingKey: () => deps.check.sealingKey(site),
                saveNotes: async (lessonId) =>
                  (await deps.saveNotes?.({ site, courseId, lessonId })) ??
                  false,
                saveOutline: async () => {
                  await model.outline(site, courseId, true, true);
                },
                report: (message) => progress.report({ message }),
                cancelled: () => token.isCancellationRequested,
                sameAccount: async () => (await deps.who?.(site)) === account,
              },
              items,
            ),
          ),
      );
      updateRunnable();
      // Another account is signed in now: this result is not theirs to see.
      if ((await deps.who?.(site)) !== account)
        return showInfo("You switched accounts. The download was stopped.");
      showInfo(downloadLine(result));
    } catch (error) {
      showError(`The section could not be downloaded. ${reason(error)}`);
    }
  }

  /** Makes sure the lab is on disk; its online draft is looked at meanwhile. Undefined when it cannot be had. */
  async function prepareLab(
    args: LabArgs,
    /** The account it is for: with another one signed in, nothing is written or sent. */
    asked?: string,
  ): Promise<{ folder: string; entryFile: string } | undefined> {
    const account = asked ?? (await deps.who?.(args.site));
    // Set up here before, for this account: it opens as it is, with nothing to wait for.
    const here = await folderOfLab(args.site, args.assignmentId);
    const state = here && (await readLabState(here));
    if (here && state && state.account === account) {
      void syncNow(here, account);
      return { folder: here, entryFile: join(here, state.entry) };
    }
    const outline = await model.outline(args.site, args.courseId);
    const location = labLocations(outline).get(args.assignmentId);
    if (!location) return void showInfo(NO_LAB);
    const root = await pickRoot(args.site, args.courseId, {
      kind: "lab",
      ...args,
      account,
    });
    if (!root) return undefined;
    const made = await serial(() =>
      setup.ensureLab(args.site, root, location, account),
    );
    // The known spelling of the folder, so Run and sync see one folder, not two.
    const folder = known.add(made.folder);
    const { entryFile, skipped } = made;
    updateRunnable();
    if (skipped.length) showInfo(`Skipped: ${skipped.join(", ")}`);
    // Just downloaded: there is nothing newer to look for.
    if (made.made) syncedAt.set(folder, Date.now());
    else void syncNow(folder, account);
    return { folder, entryFile };
  }

  const opening = createLabOpening({ mark: deps.opening, waitMs: 3000 });

  /** The lab's checks and past tries, asked for together with its files. */
  function getRest(args: LabArgs): Promise<unknown> {
    const labKey = `${args.site}|${args.assignmentId}`;
    const suite = prefetchSuite(
      { api: deps.check.api, store: deps.check.suites },
      args.site,
      args.assignmentId,
    );
    void suite.then((ok) => ok && deps.suiteReady?.(labKey));
    const tries = refreshServerHistory({
      api: deps.check.api,
      attempts: deps.check.attempts,
      site: args.site,
      assignmentId: args.assignmentId,
      log: deps.log,
      tests: async (k) => {
        await suite;
        return (await deps.check.suites.read(k))?.tests;
      },
      // The merge can finish an attempt the strip still shows as checking.
      changed: () => {
        deps.suiteReady?.(labKey);
        void runCheckNow
          .resync(labKey)
          .catch((error) =>
            deps.log(`labs: could not refresh the attempt — ${reason(error)}`),
          );
      },
    });
    return Promise.all([suite, tries]);
  }

  async function openLab(
    args: LabArgs,
    /** The account that asked, when the request outlived a window reload. */
    asked?: string,
  ): Promise<void> {
    const account = asked ?? (await deps.who?.(args.site));
    await opening(args.assignmentId, {
      files: () => prepareLab(args, account),
      rest: async () => {
        const known = await deps.check.suites.read(
          `${args.site}|${args.assignmentId}`,
        );
        const rest = getRest(args);
        // With its task on this computer there is nothing to wait for.
        if (!known) await rest;
      },
      show: async (lab, latest) => {
        // Somebody else signed in meanwhile: the lab is not opened for them.
        const now = await deps.who?.(args.site);
        if (account !== undefined && now !== undefined && now !== account)
          return;
        await show(args, lab, account, latest);
      },
      failed: (error) => {
        // A request that outlived a reload is dropped quietly for another account.
        if (asked !== undefined && error instanceof WrongAccountError) return;
        fail(error);
      },
    });
  }

  async function show(
    args: LabArgs,
    lab: { folder: string; entryFile: string },
    account: string | undefined,
    latest: () => boolean,
  ): Promise<void> {
    const state = await readLabState(lab.folder);
    // Not opened after all: the panel goes back to the lab that is still on screen.
    const turnBack = async () => {
      const on = vscode.window.activeTextEditor?.document.uri;
      if (on?.scheme === "file") await deps.turnTo(on.fsPath);
    };
    // The panel is drawn first: its page takes as long as the editor does, so both change together.
    await Promise.race([
      deps
        .turnTo(lab.entryFile)
        .catch((error) =>
          deps.log(`labs: could not draw the panel — ${reason(error)}`),
        ),
      new Promise((late) => setTimeout(late, 250)),
    ]);
    // Another lab was pressed meanwhile, and may be open already.
    if (!latest()) return turnBack();
    await showLab(
      {
        showFile: async (file) => {
          try {
            await vscode.window.showTextDocument(vscode.Uri.file(file), {
              viewColumn: vscode.ViewColumn.One,
            });
          } catch (error) {
            await turnBack();
            throw error;
          }
        },
        openPage: () =>
          deps.openRunTests({
            site: args.site,
            courseId: args.courseId,
            lessonId: args.lessonId,
            kind: "lab-run",
            assignmentId: args.assignmentId,
          }),
      },
      state?.kind ?? "function",
      lab.entryFile,
    );
    if (state && (state.kind === "node" || state.kind === "function")) {
      await deps.labShown();
      // Remembering is quiet: the lab is open already, so a failure here is not the learner's problem.
      try {
        const title = labLocations(
          await model.outline(args.site, args.courseId),
        ).get(args.assignmentId)?.lab.title;
        if (title && account)
          deps.opened?.(args.site, account, {
            kind: "lab",
            courseId: args.courseId,
            lessonId: args.lessonId,
            assignmentId: args.assignmentId,
            title,
          });
      } catch (error) {
        deps.log(`labs: could not remember the lab — ${reason(error)}`);
      }
    }
  }

  // One terminal per folder, tracked here and never found by name.
  const terminals = new Map<string, vscode.Terminal>();
  const closeListener = vscode.window.onDidCloseTerminal((closed) => {
    for (const [folder, terminal] of terminals)
      if (terminal === closed) terminals.delete(folder);
  });
  // A file run with VS Code's own Node.js: it has no `node` command to type, so a terminal of ours starts it.
  let ownRun: AbortController | undefined;

  async function runIn(folder: string, file: string): Promise<void> {
    const command = runCommand(relative(folder, file));
    if (!command) return showError(UNSAFE_NAME);
    const check = await deps.nodeFor(file);
    if (check.ok && check.node !== "node") {
      const terminal = deps.fileTerminal;
      ownRun?.abort();
      const { signal } = (ownRun = new AbortController());
      terminal.show();
      terminal.clear();
      const port = await freePort();
      if (signal.aborted) return;
      await terminal.runProgram({
        node: check.node,
        folder,
        entry: relative(folder, file),
        port,
        waitMs: 86_400_000,
        signal,
      });
      return;
    }
    if (!check.ok) {
      // The extension host's PATH can differ from the terminal's, so offer to run anyway.
      const choice = await vscode.window.showErrorMessage(
        check.message,
        "Download Node.js",
        "Run anyway",
      );
      if (choice === "Download Node.js" && check.link)
        await vscode.env.openExternal(vscode.Uri.parse(check.link));
      if (choice !== "Run anyway") return;
    }
    let terminal = terminals.get(folder);
    if (!terminal || terminal.exitStatus !== undefined) {
      terminal = vscode.window.createTerminal({
        name: FLAVOUR.displayName,
        cwd: folder,
        iconPath: deps.terminalIcon,
      });
      terminals.set(folder, terminal);
    }
    terminal.show();
    terminal.sendText(command);
  }

  /** The lab a file belongs to: its folder is a known lab folder with a readable state. */
  async function labOfFile(file: string) {
    return (await labForFile(file))?.state;
  }
  async function labForFile(file: string) {
    await scanned;
    const folder = folderOf(file, known.list());
    const state = folder ? await readLabState(folder) : undefined;
    return folder && state ? { state, folder } : undefined;
  }

  let inLabCheck = 0;
  /** The Run with Node button shows for a runnable file inside a known folder; Check my answer for any file of a lab. */
  /** The file the learner is on. Beside the answer or an old try it is their own, whichever side the cursor is in. */
  function fileInView(): vscode.Uri | undefined {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const own =
      tab instanceof vscode.TabInputTextDiff
        ? [tab.original, tab.modified].find((uri) => uri.scheme === "file")
        : undefined;
    return own ?? vscode.window.activeTextEditor?.document.uri;
  }
  function updateRunnable(): void {
    const file = fileInView();
    const on =
      file?.scheme === "file" &&
      isRunnable(file.fsPath) &&
      folderOf(file.fsPath, known.runnable()) !== undefined;
    void vscode.commands.executeCommand("setContext", id("runnable"), on);
    const mine = ++inLabCheck;
    void (
      file?.scheme === "file" ? labForFile(file.fsPath) : Promise.resolve()
    ).then(async (lab) => {
      // A newer editor change has already asked again.
      if (mine !== inLabCheck) return;
      void vscode.commands.executeCommand(
        "setContext",
        id("inLab"),
        lab !== undefined,
      );
      if (lab && lab.state.site === (await deps.signedInSite()))
        freshen(lab.folder);
    });
  }
  const editorListener = vscode.Disposable.from(
    vscode.window.onDidChangeActiveTextEditor(updateRunnable),
    vscode.window.tabGroups.onDidChangeTabs(updateRunnable),
  );

  async function runFile(uri?: vscode.Uri): Promise<void> {
    const file = (uri ?? vscode.window.activeTextEditor?.document.uri)?.fsPath;
    if (!file || !isRunnable(file)) return;
    await scanned;
    const folder = folderOf(file, known.runnable());
    if (!folder)
      return showError(
        `${basename(file)} is not in a ${FLAVOUR.displayName} lab or examples folder.`,
      );
    await runIn(folder, file);
  }

  /** The arguments given; from the editor's title button (a file address or nothing), the active file's lab. */
  async function labArgsFor(arg?: LabArgs | vscode.Uri) {
    if (arg && "assignmentId" in arg) return arg;
    const file = (arg ?? fileInView())?.fsPath;
    const state = file ? await labOfFile(file) : undefined;
    if (!state || state.lessonId === null)
      return void showError(
        `This file is not in a ${FLAVOUR.displayName} lab that belongs to a lesson.`,
      );
    return {
      site: state.site,
      courseId: state.courseId,
      lessonId: state.lessonId,
      assignmentId: state.assignmentId,
    };
  }

  const nodeAt = async (file: string) => {
    const check = await deps.nodeFor(file);
    if (!check.ok) throw nodeStopped(check);
    return check.node;
  };
  const runCheckNow = createRunCheck({
    ...deps.check,
    saveFiles: (folder) => saveDirty(folder),
    sync: {
      check: (folder, account) => {
        syncedAt.set(folder, Date.now());
        return sync.check(folder, { wait: false, account });
      },
      pulls: sync.pulls,
    },
    readFiles: (folder, state) => readLabFilesHere(folder, state.assignmentId),
    nodePath: () => nodeAt(currentEntry),
  });
  let currentEntry = "";

  /** Run: a lab's arguments, or the active lab file. `picked`: only these checks (VS Code's own buttons send other things there). */
  async function runCheck(
    arg?: LabArgs | vscode.Uri,
    picked?: unknown,
    stop?: AbortSignal,
  ): Promise<void> {
    try {
      const args = await labArgsFor(arg);
      if (!args) return;
      const some = Array.isArray(picked) ? (picked as string[]) : undefined;
      // What is on this computer runs, so it starts at once: the copy in view, else the one known.
      const file = (arg && !("assignmentId" in arg) ? arg : fileInView())
        ?.fsPath;
      const inView = file ? await labForFile(file) : undefined;
      const folder =
        inView?.state.site === args.site &&
        inView.state.assignmentId === args.assignmentId &&
        isFor(inView.state, await deps.who?.(args.site))
          ? inView.folder
          : ((await folderOfLab(args.site, args.assignmentId)) ??
            (await prepareLab(args))?.folder);
      if (!folder) return;
      for (const last of [false, true]) {
        const state = await readLabState(folder);
        if (!state)
          return showError("This lab's files are missing. Open it again.");
        // The entry comes from the server: it must lie inside the lab folder.
        currentEntry = join(folder, state.entry);
        if (!folderOf(currentEntry, [folder]))
          return showError("This lab's entry file is outside its folder.");
        // The attempt counts for whoever is signed in, so the folder must be theirs.
        if (!isFor(state, await deps.who?.(state.site)))
          return showInfo("You switched accounts. Press the button again.");
        // Stopped while the lab was made ready.
        if (stop?.aborted) return;
        if (some) return await runCheckNow.runSome(state, folder, some);
        const held = await runCheckNow.run(state, folder);
        if (held === "blocked")
          return showInfo(
            `This try was not sent to ${FLAVOUR.displayName}. Answer the question about your code, then press Run again.`,
          );
        if (held === "error")
          return showError(
            "This try was not sent: the lab files could not be read. Close any program using them, then press Run again.",
          );
        // Newer code came from the website while the checks ran: that is what counts, so it runs once more.
        if (held !== "again" || last) return;
      }
    } catch (error) {
      if (error instanceof LabFilesError) showError(error.message);
      else fail(error);
    }
  }

  /** The folder this course was set up in on this computer, while that folder is still open. */
  function setupRoot(site: string, courseId: string): string | undefined {
    const root = workspaceState.get<string>(`setup:${site}|${courseId}`);
    return root && folderPaths().includes(root) ? root : undefined;
  }

  /** Where examples go without asking: the course's set-up folder, else the one remembered, else the only (or first) open folder. */
  function quietRoot(site: string, courseId: string): string {
    const paths = folderPaths();
    const remembered = [
      workspaceState.get<string>(`setup:${site}|${courseId}`),
      workspaceState.get<string>(`root:${site}|${courseId}`),
    ].find((r) => r && paths.includes(r));
    return remembered ?? paths[0]!;
  }

  /**
   * A quiz was opened: put the code examples of its notes in a folder. With no
   * folder open, nothing happens: no question during a quiz.
   */
  async function makeExamples(args: {
    site: string;
    courseId: string;
    lessonId: string;
  }): Promise<void> {
    try {
      if (folderPaths().length === 0) return;
      const { site, courseId, lessonId } = args;
      const outline = await model.outline(site, courseId);
      if (!hasLabs(outline)) return;
      const section = outline.sections.find((s) =>
        s.lessons.some((l) => l.id === lessonId),
      );
      const lesson = section?.lessons.find((l) => l.id === lessonId);
      if (!section || !lesson || lesson.locked || !lesson.quizAssignmentId)
        return;
      const made = await serial(() =>
        setup.ensureExamples(
          site,
          quietRoot(site, courseId),
          outline.course,
          section.lessons,
          lesson,
        ),
      );
      if (!made) return;
      known.addExamples(made.folder);
      updateRunnable();
      if (made.written === 0) return;
      // No toast: it sat over the quiz strip's Next button. The folder shows in the Explorer.
      deps.log(`labs: quiz examples are in ${made.folder}`);
    } catch (error) {
      // The quiz is already open: a failure here is logged, not shown.
      deps.log(
        `[${new Date().toISOString()}] labs: examples failed — ${(error as Error).message}`,
      );
    }
  }

  /** True when something was saved. */
  async function saveTyped(folder: string): Promise<boolean> {
    const saved = await Promise.all(
      vscode.workspace.textDocuments
        .filter((doc) => {
          const from = relative(folder, doc.uri.fsPath);
          return (
            doc.isDirty &&
            doc.uri.scheme === "file" &&
            from !== "" &&
            !from.startsWith("..") &&
            !isAbsolute(from)
          );
        })
        .map((doc) => doc.save()),
    );
    return saved.includes(true);
  }
  const saveDirty = async (folder: string) => void (await saveTyped(folder));

  /** The folder of the lab this site's lab has on this computer, if any. */
  async function folderOfLab(site: string | undefined, assignmentId: string) {
    await scanned;
    const account = site && (await deps.who?.(site));
    for (const folder of known.list()) {
      const state = await readLabState(folder);
      if (
        state?.assignmentId === assignmentId &&
        state.site === site &&
        isFor(state, account)
      )
        return folder;
    }
    return undefined;
  }

  const readerFor = (
    folderOf: (assignmentId: string) => Promise<string | undefined>,
    check: LabReaderDeps["check"] = (folder, opts) => sync.check(folder, opts),
  ) =>
    createLabReader({
      folderOf,
      check,
      saveDirty,
    });
  /** The lab's files as they are on this computer: the site is not asked, as when it is down. */
  const readLabFilesHere = async (folder: string, assignmentId: string) =>
    (
      await readerFor(
        async () => folder,
        async () => "offline",
      ).read(assignmentId, { allowOffline: true })
    ).files;
  const reader = readerFor(async (assignmentId) =>
    folderOfLab(await deps.signedInSite(), assignmentId),
  );

  return {
    setupCourse: setupCourseOf,
    downloadSection: downloadSectionOf,
    // One argument only: the account a resumed request was for is never a command's to pass.
    openLab: (args: LabArgs) => openLab(args),
    makeFolder,
    runFile,
    runCheck,
    /** Stops the check that is running. */
    haltCheck: runCheckNow.halt,
    onCheckState: runCheckNow.onState,
    /** Seals and sends the attempts that are waiting; first rebuilds any that a reload lost the sealed copy of, found by the store's index, not by opening folders. Never throws. */
    flushAttempts: async () => {
      try {
        await runCheckNow.rebuildAll();
      } catch (error) {
        deps.log(`labs: could not look for unsent attempts — ${reason(error)}`);
      }
      // Attempts made before the index existed are found by their lab folder.
      try {
        await scanned;
        const site = await deps.signedInSite();
        for (const folder of known.list()) {
          const state = await readLabState(folder);
          if (state && state.site === site)
            await runCheckNow.rebuild(`${state.site}|${state.assignmentId}`);
        }
      } catch (error) {
        deps.log(`labs: could not look for unsent attempts — ${reason(error)}`);
      }
      await runCheckNow.flush().catch(() => {});
    },
    pendingAttempts: runCheckNow.pending,
    showStatusFor: runCheckNow.showStatusFor,
    /** Another account (or nobody) is signed in to the site: the old results leave the screen. */
    accountChanged: (site: string) => {
      active.clear();
      syncedAt.clear();
      return runCheckNow.accountChanged(site);
    },
    /** Asks the server again for every lab of this site that has an attempt still checking. Never throws. */
    async reaskChecking(): Promise<void> {
      // The labs the index already asked for: the folder loop below leaves them out.
      const asked = new Set<string>();
      try {
        await runCheckNow.reaskAll(asked);
      } catch (error) {
        deps.log(`labs: could not re-ask the checks — ${reason(error)}`);
      }
      try {
        await scanned;
        const site = await deps.signedInSite();
        for (const folder of known.list()) {
          const state = await readLabState(folder);
          if (state && state.site === site) {
            const labKey = `${state.site}|${state.assignmentId}`;
            if (!asked.has(labKey)) await runCheckNow.reask(labKey);
          }
        }
      } catch (error) {
        deps.log(`labs: could not re-ask the checks — ${reason(error)}`);
      }
    },
    /** The server's answer to an attempt, from the outbox or a fetch. */
    answer: runCheckNow.answer,
    /** The server refused an attempt: it is `not-checked`, here and on screen. */
    refused: (labKey: string, attemptId: string, author?: string) =>
      runCheckNow.setStatus(labKey, attemptId, "not-checked", author),
    /** A `coding.checked` event arrived. */
    checked: runCheckNow.checked,
    /** The lab (state and folder) a file belongs to, for the strip. */
    labForFile,
    saveDirty,
    runLab: runCheck,
    /** A quiz was opened: its code examples go to a folder. */
    quizOpened: (args: OpenArgs): Promise<void> =>
      args.kind === "quiz" ? makeExamples(args) : Promise.resolve(),
    /** The lab's local files for the Run tests page; `LabFilesError` says why not. */
    readLabFiles: reader.read,
    readLabFilesHere,
    updateRunnable,
    /** A learner's progress can unlock lessons: give a set-up course the new labs. */
    async topUp(site: string, courseId: string): Promise<void> {
      const root = setupRoot(site, courseId);
      if (!root) return;
      try {
        const outline = await model.outline(site, courseId);
        if (!hasLabs(outline)) return;
        for (const location of labLocations(outline).values())
          // One lab that cannot be set up must not stop the labs after it.
          try {
            known.add(
              (await serial(() => setup.ensureLab(site, root, location)))
                .folder,
            );
          } catch (error) {
            deps.log(
              `[${new Date().toISOString()}] labs: ${location.lab.title} could not be set up — ${reason(error)}`,
            );
          }
      } catch (error) {
        deps.log(
          `[${new Date().toISOString()}] labs: top-up failed — ${(error as Error).message}`,
        );
      }
    },
    registerFolder: (folder: string) => {
      known.add(folder);
      updateRunnable();
    },
    setupRoot,
    /** A folder of code examples was made (a note's Try it): Run works for its files. */
    registerExamples: (folder: string) => {
      known.addExamples(folder);
      updateRunnable();
    },
    /** Every lab of the signed-in site that was changed here and not uploaded yet. The others are looked at when they come into view. */
    async syncAll(): Promise<void> {
      const site = await deps.signedInSite();
      if (!site) return;
      await scanned;
      for (const folder of known.list()) {
        if ((await readLabState(folder))?.site !== site) continue;
        if (await sync.changedHere(folder)) await syncNow(folder);
      }
      updateRunnable();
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
      else if (action.kind === "section") {
        // Another account signed in meanwhile: the request is dropped quietly.
        if (await resumeSection(action, async (site) => deps.who?.(site)))
          await downloadSectionOf(
            action.site,
            action.courseId,
            action.sectionId,
          );
      } else if (action.kind === "start")
        await vscode.commands.executeCommand(id("getStarted"));
      // Anything else is from an older version: taken above, and dropped.
      else if (action.kind === "lab") {
        const { site, courseId, lessonId, assignmentId, account } = action;
        if (
          account !== undefined &&
          (await resumeSection({ site, account }, async (s) => deps.who?.(s)))
        )
          await openLab({ site, courseId, lessonId, assignmentId }, account);
      }
    },
    dispose: () => {
      sync.dispose();
      clearInterval(timeTimer);
      activeListener.dispose();
      onlineProvider.dispose();
      onlineText.clear();
      closeListener.dispose();
      editorListener.dispose();
    },
  };
}
