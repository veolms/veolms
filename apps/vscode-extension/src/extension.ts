import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

import { myQuizAssignmentsResponseSchema } from "@veolms/contracts";
import * as vscode from "vscode";

import { createApi } from "./api.ts";
import { createAnswerDocs } from "./answer-docs.ts";
import { createAttemptDocs, type DocsLab } from "./attempt-docs.ts";
import { fetchAnswer } from "./lab-answer.ts";
import { createAttempts } from "./attempts.ts";
import { createCheckMarks } from "./check-marks.ts";
import { createMarksPort } from "./check-marks-port.ts";
import { createCheckTerminal, type TerminalLab } from "./check-terminal.ts";
import { columnOf, createFocusMode, normPath } from "./focus-mode.ts";
import { createLazyTerminal } from "./lazy-terminal.ts";
import { createMyServer, type MyServer } from "./my-server.ts";
import { freePort } from "./run-check.ts";
import { createAuth } from "./auth.ts";
import { platformOf } from "./bridge-host.ts";
import { createDeepLink } from "./deeplink.ts";
import { createFollow } from "./follow.ts";
import { openLesson } from "./open-lesson.ts";
import { createPassedLab } from "./passed-lab.ts";
import { createDiscovery } from "./discovery.ts";
import { FLAVOUR, id, siteFor } from "./flavour.ts";
import {
  createCheckLine,
  createLabResults,
  createPageSide,
  decorationFor,
  runStatusBar,
} from "./lab-results.ts";
import { createLabSetup } from "./lab-setup.ts";
import { createSuiteStore, loadSealingKey } from "./lab-suite.ts";
import { createOutbox } from "./outbox.ts";
import { createLabs } from "./labs-commands.ts";
import { createLive, type LiveStatus } from "./live.ts";
import { homeItem } from "./home-item.ts";
import { logoFile } from "./logo.ts";
import { OpenFileError, createFileOpener } from "./open-file.ts";
import { createPanel } from "./panel.ts";
import { createPendingSetup } from "./pending-setup.ts";
import { createWebviewView } from "./panel-view.ts";
import { createNotes } from "./notes.ts";
import { runAsNode } from "@veolms/code-checker";
import { checkNode, type NodeCheck } from "./lab-run.ts";
import { HEADS_UP, NODE_LINK, nodeWords } from "./node-ready.ts";
import { createDownloadNotes, downloadLine } from "./offline-pack.ts";
import { createToday } from "./practice-today.ts";
import { createNotesView } from "./notes-view.ts";
import { createQuizView } from "./quiz-view.ts";
import { createStripView, writeInsideLab } from "./strip-view.ts";
import { SiteList, normaliseSite } from "./sites.ts";
import { createAccountWatch } from "./account-watch.ts";
import { createTips } from "./tips.ts";
import { createTokenStore, originOfKey } from "./tokens.ts";
import {
  createContinue,
  createLastOpened,
  createRemember,
} from "./last-opened.ts";
import { createSavedOutlines } from "./saved-outline.ts";
import { createTreeModel, type OpenArgs } from "./tree-model.ts";
import { CoursesTreeProvider } from "./tree.ts";
import { pausedWords, whenTrusted } from "./trust.ts";

/** Runs a command and gives back what it printed. */
const execNode = (command: string, args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(
      command,
      args,
      { timeout: 5000, env: { ...process.env, ...runAsNode(command) } },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    ),
  );

export function activate(
  context: vscode.ExtensionContext,
): Promise<void> | undefined {
  let started: Promise<void> | undefined;
  context.subscriptions.push(
    whenTrusted(
      vscode.workspace,
      paused,
      () =>
        // VS Code 1.93 lets go of a disposed tree a tick late, and would take the new one of the same id with it.
        (started = new Promise((done) => setImmediate(done)).then(() =>
          start(context),
        )),
      (error) => {
        console.error(error);
        void vscode.window.showErrorMessage(
          `${FLAVOUR.displayName} could not start. Reload the window to try again.`,
        );
      },
    ),
  );
  return started;
}

/** All that runs in a folder not trusted yet: the welcome, and an answer for each way in. */
function paused(): vscode.Disposable {
  void vscode.commands.executeCommand("setContext", id("paused"), true);
  const say = async (link?: string) => {
    const trust = "Trust this folder";
    const picked = await vscode.window.showInformationMessage(
      pausedWords(FLAVOUR.displayName, link),
      trust,
    );
    if (picked === trust)
      await vscode.commands.executeCommand("workbench.trust.manage");
  };
  return vscode.Disposable.from(
    vscode.window.registerTreeDataProvider<vscode.TreeItem>(id("courses"), {
      getChildren: () => [],
      getTreeItem: (item) => item,
    }),
    vscode.window.registerUriHandler({ handleUri: (uri) => say(uri.path) }),
    ...["signIn", "continue", "getStarted", "makeFolder", "checkNode"].map(
      (name) => vscode.commands.registerCommand(id(name), () => say()),
    ),
    {
      dispose: () =>
        void vscode.commands.executeCommand("setContext", id("paused"), false),
    },
  );
}

/** Remembers that a quiz's output had its own column. */
const QUIZ_OUTPUT = "quizOutputOpen";

/** Everything the extension does, once the folder is trusted. */
async function start(context: vscode.ExtensionContext): Promise<void> {
  const fixedSite = siteFor(FLAVOUR, {
    development: context.extensionMode === vscode.ExtensionMode.Development,
    devSite: process.env.VEOLMS_DEV_SITE,
  });
  const sites = new SiteList(context.globalState, fixedSite);
  const tokens = createTokenStore(context.secrets);
  const discovery = createDiscovery({
    fetch: (url, init) => fetch(url, init),
    sites,
  });
  const api = createApi({
    fetch: (url, init) => fetch(url, init),
    tokens,
    apiBase: (site) => discovery.apiBaseOf(site),
    notify: (message) => void vscode.window.showInformationMessage(message),
  });
  const labResults = createLabResults();
  const storageRoot = context.globalStorageUri.fsPath;
  const output = vscode.window.createOutputChannel(FLAVOUR.displayName);
  // Each signed-in account keeps its own attempts, so one learner's never show for another.
  const attempts = createAttempts(
    storageRoot,
    (site) => tokens.account(site),
    (line) => output.appendLine(line),
  );
  const lastOpened = createLastOpened(context.globalState, Date.now);
  // Per computer, not per account.
  const tips = createTips(context.globalState);
  // Remembered for the account signed in now; the first Continue row reads it back.
  const remember = createRemember({
    who: (site) => tokens.account(site),
    set: async (site, account, item) => {
      await lastOpened.set(site, account, item);
      // The course list moves "You are here" and goes to the opened row.
      model.redraw();
      follow.show();
    },
  });
  // The last "Download for offline" result per section: shown on its row until VS Code restarts.
  const downloads = createDownloadNotes();
  // The live stream's state and site: polling for a verdict is only for when it is not live for that site.
  let streamState: LiveStatus["state"] = "off";
  let streamSite: string | undefined;
  const streamLive = (site: string) =>
    streamState === "live" && streamSite === site;
  // Get started ticks its steps off these; signedIn is set with the tree's description.
  const syncFolder = () =>
    void vscode.commands.executeCommand(
      "setContext",
      id("folderReady"),
      (vscode.workspace.workspaceFolders?.length ?? 0) > 0,
    );
  syncFolder();
  const readNode = async () => {
    const version = await execNode("node", ["-v"]).catch(() => undefined);
    const node = nodeWords({ version });
    await vscode.commands.executeCommand(
      "setContext",
      id("nodeReady"),
      node.ready,
    );
    return node;
  };
  void readNode(); // not awaited: starting never waits for it
  const offerNode = async (text: string) => {
    if (await vscode.window.showInformationMessage(text, NODE_LINK.label))
      await vscode.env.openExternal(vscode.Uri.parse(NODE_LINK.url));
  };
  const nodeFor = async (file: string): Promise<NodeCheck> => {
    const node = await checkNode({ exec: execNode }, file);
    // Said once on this computer; Get started keeps saying it.
    if (node.ok && node.none && !context.globalState.get(id("nodeHeadsUp"))) {
      void context.globalState.update(id("nodeHeadsUp"), true);
      void offerNode(HEADS_UP);
    }
    return node;
  };
  const passedLab = createPassedLab(
    context.globalState,
    () =>
      void vscode.commands.executeCommand("setContext", id("passedLab"), true),
  );
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(syncFolder),
  );
  // The website's streak and today's minutes toward its goal, with the site they were read from.
  let todayRead:
    { words: { short: string; long: string }; site: string } | undefined;
  // The one ProCodrr item: the goal on it, and a hover with the streak, the account and the links.
  const homeStatus = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    0,
  );
  let homeDraws = 0;
  const drawHome = async () => {
    const draw = ++homeDraws;
    const site = sites.active();
    const userName = site ? (await tokens.get(site))?.userName : undefined;
    if (draw !== homeDraws) return; // a later draw has newer news
    const icon = `$(${FLAVOUR.name}-logo)`;
    const view = homeItem({
      icon,
      name: FLAVOUR.displayName,
      userName,
      live: streamState,
      today: todayRead?.site === site ? todayRead?.words : undefined,
    });
    homeStatus.text = view.text;
    homeStatus.command = id(view.signedIn ? "showView" : "signIn");
    const hover = new vscode.MarkdownString(undefined, true);
    hover.appendMarkdown(`${icon} **${FLAVOUR.displayName}**`);
    // As text: a learner's name is never read as markdown or a command link.
    for (const line of view.lines) {
      hover.appendMarkdown("\n\n");
      hover.appendText(line);
    }
    if (view.signedIn) {
      const goal = encodeURIComponent(
        JSON.stringify([`${site}/settings/learning`]),
      );
      hover.appendMarkdown(
        `\n\n---\n\n[Continue](command:${id("continue")}) &nbsp; [Change goal](command:vscode.open?${goal}) &nbsp; [Show tips again](command:${id("showTips")})`,
      );
    }
    hover.isTrusted = {
      enabledCommands: [id("continue"), "vscode.open", id("showTips")],
    };
    homeStatus.tooltip = hover;
    homeStatus.show();
  };
  const today = createToday({
    api,
    show: (words, site) => {
      todayRead = words && site ? { words, site } : undefined;
      void drawHome();
    },
  });
  /** Asks for the active account's numbers; with nobody signed in the item hides. */
  const refreshToday = () => {
    const site = sites.active();
    if (site) void today.refresh(site);
    else today.clear();
    void drawHome(); // who is shown may have changed, whatever the read brings
  };
  context.subscriptions.push(
    homeStatus,
    // A window left open overnight asks again when the learner comes back to it.
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) refreshToday();
    }),
  );
  const model = createTreeModel({
    sectionNote: (site, sectionId) => {
      const r = downloads.get(site, sectionId);
      return r && downloadLine(r);
    },
    sectionFailed: (site, sectionId) =>
      downloads.get(site, sectionId)?.failed ?? [],
    continueRow: (site, only) => continuing.row(site, only),
    last: async (site) => {
      const account = await tokens.account(site);
      return account === undefined ? undefined : lastOpened.get(site, account);
    },
    loaded: passedLab.outline,
    sites,
    tokens,
    api,
    saved: createSavedOutlines(storageRoot),
    who: (site) => tokens.account(site),
    fixedSite: fixedSite !== null,
    // A saved attempt survives a window reload; a result from this session counts too.
    started: async (site, assignmentId) =>
      labResults.get(assignmentId) !== undefined ||
      (await attempts.list(`${site}|${assignmentId}`)).length > 0,
  });
  const continuing = createContinue({
    who: (site) => tokens.account(site),
    last: lastOpened.get,
    onlyCourse: (site) => model.onlyCourse(site),
    cachedOutline: (site, courseId) => model.cachedOutline(site, courseId),
    outline: (site, courseId, fresh) => model.outline(site, courseId, fresh),
    // Unknown (offline or an error) counts as unfinished.
    quizPassed: async (site, assignmentId, account) =>
      (
        await api.get(
          site,
          "/me/quizzes",
          myQuizAssignmentsResponseSchema,
          account,
        )
      ).assignments.find((a) => a.id === assignmentId)?.latestPassed ??
      undefined,
  });
  const provider = new CoursesTreeProvider(model);
  const treeView = vscode.window.createTreeView(id("courses"), {
    treeDataProvider: provider,
  });
  const follow = createFollow({
    visible: () => treeView.visible,
    find: model.lastRow,
    // Never takes the keyboard from the code.
    reveal: (row) =>
      treeView.reveal(row, { select: true, focus: false, expand: true }),
    log: (line) => output.appendLine(line),
  });
  context.subscriptions.push(
    treeView.onDidChangeVisibility(follow.visibilityChanged),
  );
  const syncDescription = () =>
    void model.viewDescription().then((text) => {
      treeView.description = text;
      // There is a description only when signed in. Neither key is set before the first token read.
      const signedIn = text !== undefined;
      void vscode.commands.executeCommand(
        "setContext",
        id("signedIn"),
        signedIn,
      );
      void vscode.commands.executeCommand(
        "setContext",
        id("signedOut"),
        !signedIn,
      );
    });
  // Every refresh (start, sign in or out, site switch) can change who is shown.
  const stopDescription = model.onDidChange(syncDescription);
  syncDescription();
  const confirm = async (message: string) =>
    (await vscode.window.showWarningMessage(
      message,
      { modal: true },
      "Yes",
    )) === "Yes";
  const showError = (message: string) =>
    void vscode.window.showErrorMessage(message);
  const showInfo = (message: string) =>
    void vscode.window.showInformationMessage(message);
  const auth = createAuth({
    api,
    tokens,
    sites,
    openExternal: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
    confirm,
    showError,
    showInfo,
    now: Date.now,
    fixedSite,
    editor: vscode.env.uriScheme,
  });

  const terminalIcon = vscode.Uri.file(
    logoFile(context.extensionUri.fsPath, FLAVOUR.name),
  );
  // Our own terminal, made the first time a lab is checked.
  const terminal = createLazyTerminal(() =>
    createCheckTerminal(FLAVOUR.displayName, undefined, terminalIcon),
  );
  const fileTerminal = createLazyTerminal(() =>
    createCheckTerminal(FLAVOUR.displayName, undefined, terminalIcon),
  );
  context.subscriptions.push(fileTerminal);
  // The learner's own server, started from the strip's "Send a request" box; it runs in the same terminal.
  const server = (myServer = createMyServer({
    terminal,
    freePort,
    nodePath: async (entry) => {
      const node = await nodeFor(entry);
      return node.ok ? node.node : "node";
    },
  }));
  context.subscriptions.push(
    // Registered before the terminal exists, so this runs before the lazy terminal forgets itself and owns() still says yes.
    vscode.window.onDidCloseTerminal((t) => {
      if (terminal.owns?.(t)) strip.terminalClosed();
    }),
    { dispose: () => server.stop() },
  );
  // The lab whose checklist is in the terminal: the one link provider points into it.
  let inTerminal: TerminalLab | undefined;
  const showing = (lab: TerminalLab) => {
    terminal.begin?.(lab.folder);
    inTerminal = lab;
  };
  context.subscriptions.push(
    vscode.window.registerTerminalLinkProvider(
      terminal.linkProvider(() => inTerminal),
    ),
  );
  // One check item beside it: Run & check's words win over the lab page's.
  const checkItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    -1,
  );
  let runOnScreen = false;
  const checkLine = createCheckLine((text) => {
    if (!text) return checkItem.hide();
    checkItem.text = text;
    checkItem.tooltip = runOnScreen ? undefined : pageSide.shown?.tooltip;
    checkItem.command = runOnScreen
      ? `${id("strip")}.focus`
      : {
          command: id("openLab"),
          title: "Open lab",
          arguments: [pageSide.shown?.args],
        };
    checkItem.show();
  });
  const runBar = runStatusBar((text) => {
    runOnScreen = text !== undefined;
    checkLine.run(text);
  }, checkLine.page);
  const pageSide = createPageSide(labResults, checkLine.page);
  const suites = createSuiteStore(storageRoot);
  // The Testing view's play button does what Ctrl+Enter does, for the lab that owns the items.
  const markPort = createMarksPort(() => {
    const entry = checkMarks.entryFile();
    if (entry)
      void vscode.commands.executeCommand(
        id("runCheck"),
        vscode.Uri.file(entry),
      );
  });
  const checkMarks = createCheckMarks(markPort);
  const stripRef: {
    refresh?(labKey: string): void;
    accountChanged?(): void;
  } = {};
  // The outbox is made before the labs that own the run-check.
  const labsRef: { labs?: ReturnType<typeof createLabs> } = {};
  const outbox = createOutbox({
    root: storageRoot,
    api,
    now: Date.now,
    log: (line) => output.appendLine(line),
    // False (no window ready, or no local record): the outbox keeps the outcome and tells again.
    onAnswer: async (labKey, attemptId, response, author) =>
      (await labsRef.labs?.answer(labKey, attemptId, response, author)) ??
      false,
    // Through the run-check, so what the strip shows follows the stored status.
    onRefused: async (labKey, attemptId, author) =>
      (await labsRef.labs?.refused(labKey, attemptId, author)) ?? false,
  });
  /** The Lab panel comes up, and the keyboard goes back to the code. */
  const showStrip = async () => {
    await vscode.commands.executeCommand(`${id("strip")}.focus`);
    await vscode.commands.executeCommand(
      "workbench.action.focusActiveEditorGroup",
    );
  };
  /** A run is quiet, so its lab comes into view: the Lab panel follows the active file. */
  const revealLab = async (entryFile: string) => {
    // Pressed in the panel itself: it is on screen, and the keyboard stays there.
    if (strip.pressedRun()) return;
    quiz.end(); // as for any lab coming on screen
    const active = vscode.window.activeTextEditor?.document.uri;
    const on =
      active?.scheme === "file"
        ? await labs.labForFile(active.fsPath)
        : undefined;
    if (!on || on.folder !== (await labs.labForFile(entryFile))?.folder) {
      try {
        await vscode.window.showTextDocument(vscode.Uri.file(entryFile), {
          viewColumn:
            columnOf(entryFile, vscode.window.tabGroups.all) ??
            vscode.ViewColumn.One,
        });
      } catch (error) {
        output.appendLine(`Could not open ${entryFile}: ${String(error)}`);
        // No editor changed, so the panel is told which lab it is for: it says why a run stopped.
        await strip.retarget(entryFile);
      }
      // Set now, not when the editor's own look-up lands: the Lab view is hidden without it.
      await vscode.commands.executeCommand("setContext", id("inLab"), true);
    }
    await showStrip();
  };
  const labs = createLabs({
    api,
    timeCounted: refreshToday,
    signedInSite: async () => {
      const site = sites.active();
      return site && (await tokens.get(site)) ? site : undefined;
    },
    model,
    setup: createLabSetup({ api }),
    // Global storage: the window reloads onto a new folder, and workspace storage would not follow.
    pending: createPendingSetup(context.globalState, Date.now),
    workspaceState: context.workspaceState,
    showInfo,
    showError,
    log: (line) => output.appendLine(line),
    terminalIcon,
    nodeFor,
    fileTerminal,
    openRunTests: (args) => panel.open(args),
    // A lab on screen ends a quiz: the strip is the lab's again.
    enterFocus: (lab) => {
      quiz.end();
      return focus.enter(lab);
    },
    suiteReady: (labKey) => stripRef.refresh?.(labKey),
    opened: (site, account, item) => void remember(site, account, item),
    who: (site) => tokens.account(site),
    saveNotes: (args) => notes.save(args),
    downloaded: (site, account, sectionId, result) => {
      downloads.set(site, account, sectionId, result);
      model.redraw();
    },
    check: {
      api,
      attempts,
      outbox,
      sealingKey: (site) => loadSealingKey({ api, store: suites }, site),
      nodeVersion: (node) => execNode(node, ["-v"]),
      suites,
      terminal,
      showing,
      harness: context.asAbsolutePath("check-harness.js"),
      nodePath: async () => "node",
      reveal: revealLab,
      beforeProgram: () => strip.beforeProgram(),
      streamLive,
      refreshStrip: (labKey) => stripRef.refresh?.(labKey),
      statusBar: runBar,
      reportResult: (lab, passed, total) => {
        if (passed === total) {
          refreshToday();
          // With the stream down nothing else tells the course list: its tick and "Continue" would stay behind.
          if (!streamLive(lab.site)) model.refresh(lab.courseId);
        }
        passedLab.result(passed, total);
        if (lab.lessonId === null) return;
        const args = {
          site: lab.site,
          courseId: lab.courseId,
          lessonId: lab.lessonId,
          assignmentId: lab.assignmentId,
        };
        pageSide.fromRun(() => labResults.set(args, passed, total));
      },
      clearResult: (lab) =>
        pageSide.fromRun(() => labResults.clear(lab.assignmentId)),
    },
  });
  labsRef.labs = labs;

  const showStatus = (status: LiveStatus) => {
    streamState = status.state;
    streamSite = status.site;
    if (status.reason)
      output.appendLine(
        `[${new Date().toISOString()}] live: ${status.state} ${status.site} — ${status.reason}`,
      );
    void drawHome();
  };
  // What the lab pages reported: a badge on the lab's row, and words on the check item.
  const decorationsChanged = new vscode.EventEmitter<undefined>();
  const stopResults = labResults.onChange(() => {
    decorationsChanged.fire(undefined);
    model.redraw();
  });
  const live = createLive({
    api,
    // The stream follows the active site.
    onLearningChanged: (courseId) => {
      model.refresh(courseId);
      refreshToday();
      const site = sites.active();
      if (site) void labs.topUp(site, courseId);
    },
    onCodingChecked: (event, site) => {
      refreshToday();
      void labs
        .checked(site, event.assignmentId, event.attemptId)
        .catch((error) =>
          output.appendLine(
            `[${new Date().toISOString()}] live: could not read a verdict — ${String(error)}`,
          ),
        );
    },
    onReady: () => {
      model.refresh();
      void labs.flushAttempts();
      // A verdict sent while the stream was down is asked for now.
      void labs.reaskChecking();
    },
    onStatus: showStatus,
    timers: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
    },
    random: Math.random,
    now: Date.now,
  });
  /** The stream follows the active site, and is open only while the learner is signed in to it. */
  const syncLive = () => {
    live.start(sites.active());
    refreshToday();
  };

  const saveFile = createFileOpener({
    root: join(homedir(), FLAVOUR.displayName),
    confirmOverwrite: async (file) =>
      (
        await vscode.window.showWarningMessage(
          `${file} already exists with different text. Replace it with the page's version?`,
          { modal: true },
          { title: "Overwrite" },
          { title: "Keep mine", isCloseAffordance: true },
        )
      )?.title === "Overwrite",
    open: (file) =>
      vscode.window.showTextDocument(vscode.Uri.file(file), {
        viewColumn: vscode.ViewColumn.Beside,
        preview: false,
      }),
  });
  const panel = createPanel({
    api,
    createView: () => createWebviewView(context.extensionUri),
    nonce: () => randomBytes(16).toString("hex"),
    platform: () => platformOf(vscode.env.appName, vscode.version),
    openFile: async (folder, path, content) => {
      try {
        await saveFile(folder, path, content);
      } catch (error) {
        showError(
          error instanceof OpenFileError
            ? error.message
            : "The file could not be saved.",
        );
        throw error;
      }
    },
    readLabFiles: (assignmentId) => labs.readLabFiles(assignmentId),
    reportLabResult: (args, passed, total) =>
      labResults.set(args, passed, total),
    runLab: (args) => labs.runLab(args),
    labResults,
    openLab: (args) => labs.openLab(args),
    openNative: (args) => openLessonRow(args),
    openSite: (url) => void vscode.env.openExternal(vscode.Uri.parse(url)),
    showInfo,
    loaded: passedLab.outline,
  });
  // A site a link names is added only once it has said where its API is.
  const linkSites = {
    list: () => sites.list(),
    setActive: (origin: string) => sites.setActive(origin),
    add: async (origin: string) => {
      await discovery.discover(origin);
      await sites.add(origin);
    },
  };
  // Notes and quizzes open inside VS Code; only online labs and lab runs use the panel.
  const openLessonRow = (args: OpenArgs) =>
    openLesson(args, {
      openNotes: (a) => notesView.openNotes(a),
      openQuiz: (a) => quiz.openQuiz(a),
      openPanel: (a) => panel.open(a),
      quizOpened: (a) => labs.quizOpened(a),
      outline: (site, courseId, reread) =>
        model.outline(site, courseId, reread),
      openLab: (a) => labs.openLab(a),
      showInfo,
      showError,
    });
  const deepLink = createDeepLink({
    fixedSite,
    sites: linkSites,
    tokens,
    startSignIn: (origin) => auth.startSignIn(origin),
    confirm,
    showError,
    open: openLessonRow,
    tryIt: (link) => notesView.tryIt(link),
    now: Date.now,
  });

  const signIn = async () => {
    const site = sites.active();
    if (!site) return addSite();
    try {
      // Asked again: a site can move its API.
      await discovery.discover(site);
    } catch (error) {
      return showError((error as Error).message);
    }
    await auth.startSignIn(site);
  };

  const addSite = async () => {
    const input = await vscode.window.showInputBox({
      title: "Add a site",
      prompt: `The address of your ${FLAVOUR.displayName} site, for example https://learn.example.com`,
      validateInput: (value) => {
        try {
          normaliseSite(value);
          return undefined;
        } catch (error) {
          return (error as Error).message;
        }
      },
    });
    if (!input) return;
    const origin = normaliseSite(input);
    try {
      await discovery.discover(origin);
    } catch (error) {
      return showError((error as Error).message);
    }
    await sites.add(origin);
    await sites.setActive(origin);
    model.refresh();
    syncLive();
    await auth.startSignIn(origin);
  };

  const switchSite = async () => {
    const list = sites.list();
    if (list.length === 0) return addSite();
    const picked = await vscode.window.showQuickPick(list, {
      title: "Switch site",
      placeHolder: sites.active(),
    });
    if (!picked) return;
    await sites.setActive(picked);
    model.refresh();
    syncLive();
  };

  const openDiff = (
    left: { scheme: string; path: string },
    right: string,
    title: string,
  ) =>
    Promise.resolve(
      vscode.commands.executeCommand(
        "vscode.diff",
        vscode.Uri.from(left),
        vscode.Uri.file(right),
        title,
      ),
    ).then(() => undefined);
  const answerDocs = createAnswerDocs({
    scheme: `${FLAVOUR.name}-answer`,
    openDiff,
    pickFile: async (paths) =>
      vscode.window.showQuickPick(paths, {
        title: "Compare another file with the answer",
      }),
  });
  // Another account's answer is never left on screen.
  const dropAnswers = () => {
    answerDocs.clear();
    stripRef.accountChanged?.();
    const tabs = vscode.window.tabGroups.all
      .flatMap((g) => g.tabs)
      .filter(
        (t) =>
          t.input instanceof vscode.TabInputTextDiff &&
          t.input.original.scheme === answerDocs.scheme,
      );
    void vscode.window.tabGroups.close(tabs);
  };

  // Who each site had when this window last looked: a sign-in or sign-out in another window shows up here too.
  const accountWatch = createAccountWatch((site) => tokens.account(site));
  for (const site of sites.list()) void accountWatch.changed(site);
  /** What an account change clears, whichever window it happened in. */
  const accountChanged = (site: string) => {
    dropAnswers();
    // The last account's numbers are never shown beside the next one's name; another site's change leaves them.
    if (site === sites.active()) today.clear();
    downloads.accountChanged(site);
    void labs.accountChanged(site).catch(() => {});
    void quiz.accountChanged(site);
    model.refresh();
    refreshToday();
  };

  const signOut = async () => {
    const site = sites.active();
    if (!site) return;
    await api.signOut(site);
    live.signedOut(site);
    accountWatch.handled(site, undefined);
    accountChanged(site);
    void vscode.window.showInformationMessage(`Signed out of ${site}`);
  };

  const readLabFiles = async (lab: DocsLab) => {
    const found = await labs.labForFile(join(lab.folder, lab.entry));
    return found
      ? (
          await labs.readLabFiles(found.state.assignmentId, {
            allowOffline: true,
          })
        ).files
      : [];
  };
  const attemptDocs = createAttemptDocs({
    attempts,
    scheme: `${FLAVOUR.name}-attempt`,
    displayName: FLAVOUR.displayName,
    terminal,
    showing,
    saveFiles: (folder) => labs.saveDirty(folder),
    readFiles: readLabFiles,
    writeFile: writeInsideLab,
    openDiff,
    pickFile: async (paths) =>
      vscode.window.showQuickPick(paths, {
        title: "Compare another file with attempt",
      }),
  });
  const strip = createStripView({
    saveFiles: (folder) => labs.saveDirty(folder),
    nonce: () => randomBytes(16).toString("hex"),
    labForFile: labs.labForFile,
    suites,
    attempts,
    docs: attemptDocs,
    answerDocs,
    onCheckState: labs.onCheckState,
    online: () => streamState !== "reconnecting",
    fetchAnswer: (site, assignmentId) =>
      fetchAnswer({ api, flush: labs.flushAttempts }, site, assignmentId),
    labFiles: async (lab) => (await readLabFiles(lab)).map((f) => f.path),
    api,
    labFileContents: (lab) => readLabFiles(lab),
    openExternal: (url) => void vscode.env.openExternal(vscode.Uri.parse(url)),
    server,
    tips,
    outline: (site, courseId) => model.outline(site, courseId),
    log: (line) => output.appendLine(line),
  });
  stripRef.refresh = strip.refresh;
  stripRef.accountChanged = strip.accountChanged;
  context.subscriptions.push(strip.register(), checkItem);
  // The status bar shows the result of the lab on screen, not of another one.
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(async (e) => {
      if (e?.document.uri.scheme !== "file") return;
      const found = await labs.labForFile(e.document.uri.fsPath);
      if (found)
        labs.showStatusFor(`${found.state.site}|${found.state.assignmentId}`);
    }),
  );
  const focusItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    -2,
  );
  focusItem.text = "$(screen-normal) Leave focus";
  focusItem.tooltip = "Leave focus (Esc twice)";
  focusItem.command = id("leaveFocus");
  const focus = createFocusMode({
    commands: vscode.commands,
    state: context.globalState,
    tabs: {
      open: () =>
        vscode.window.tabGroups.all.flatMap((g) =>
          g.tabs.flatMap((t) =>
            // Only real files: untitled, git: and settings tabs are neither saved nor closed.
            t.input instanceof vscode.TabInputText &&
            t.input.uri.scheme === "file"
              ? [
                  {
                    path: t.input.uri.fsPath,
                    dirty: t.isDirty,
                    active: g.isActive && t.isActive,
                  },
                ]
              : [],
          ),
        ),
      close: async (paths) => {
        const wanted = new Set(paths.map((p) => normPath(p)));
        const tabs = vscode.window.tabGroups.all
          .flatMap((g) => g.tabs)
          .filter(
            (t) =>
              t.input instanceof vscode.TabInputText &&
              t.input.uri.scheme === "file" &&
              !t.isDirty &&
              wanted.has(normPath(t.input.uri.fsPath)),
          );
        await vscode.window.tabGroups.close(tabs);
      },
      closeCompares: async (paths) => {
        const wanted = new Set(paths.map((p) => normPath(p)));
        const schemes = [answerDocs.scheme, `${FLAVOUR.name}-attempt`];
        await vscode.window.tabGroups.close(
          vscode.window.tabGroups.all
            .flatMap((g) => g.tabs)
            .filter(
              (t) =>
                t.input instanceof vscode.TabInputTextDiff &&
                !t.isDirty &&
                schemes.includes(t.input.original.scheme) &&
                wanted.has(normPath(t.input.modified.fsPath)),
            ),
        );
      },
      show: async (paths, active) => {
        for (const p of paths)
          if (p !== active)
            await vscode.window.showTextDocument(vscode.Uri.file(p), {
              preview: false,
              preserveFocus: true,
            });
        if (active)
          await vscode.window.showTextDocument(vscode.Uri.file(active), {
            preview: false,
          });
      },
    },
    activityBar: {
      saved: () =>
        vscode.workspace
          .getConfiguration("workbench")
          .inspect("activityBar.location")?.globalValue,
      // Global, never Workspace: that would write .vscode/settings.json into the lab folder.
      set: async (value) => {
        await vscode.workspace
          .getConfiguration("workbench")
          .update(
            "activityBar.location",
            value,
            vscode.ConfigurationTarget.Global,
          );
      },
    },
    folders: () =>
      (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
    status: {
      show: () => focusItem.show(),
      hide: () => {
        focusItem.hide();
        // Focus ended (any way out): the learner's server goes with it.
        strip.leaveFocus();
      },
    },
    reveal: showStrip,
  });
  // A quiz's run output sits beside the question, so the Quiz tab with the choices stays up.
  // Kept with the folder: another window must not use it up.
  const windowState = vscode.workspace.workspaceFolders
    ? context.workspaceState
    : context.globalState;
  const quizTerminal = createLazyTerminal(() => {
    void windowState.update(QUIZ_OUTPUT, true);
    return createCheckTerminal(
      FLAVOUR.displayName,
      {
        // Beside an empty column it would leave half the window blank.
        viewColumn: vscode.window.tabGroups.activeTabGroup.tabs.length
          ? vscode.ViewColumn.Beside
          : vscode.ViewColumn.Active,
        preserveFocus: true,
      },
      terminalIcon,
    );
  });
  // VS Code closed during a quiz: it brings back the column the output was in, but empty.
  if (windowState.get(QUIZ_OUTPUT)) {
    void windowState.update(QUIZ_OUTPUT, undefined);
    void vscode.window.tabGroups.close(
      vscode.window.tabGroups.all.filter((g) => g.tabs.length === 0),
    );
  }
  const quiz = createQuizView({
    api,
    who: (site) => tokens.account(site),
    model,
    strip,
    focus,
    tips,
    terminal: {
      ...quizTerminal,
      dispose: () => {
        void windowState.update(QUIZ_OUTPUT, undefined);
        quizTerminal.dispose();
      },
    },
    storageRoot,
    nodeFor,
    showInfo,
    showError,
    opened: (site, account, item) => void remember(site, account, item),
    log: (line) => output.appendLine(line),
  });
  const notes = createNotes({
    api,
    who: (site) => tokens.account(site),
    outline: (site, courseId) => model.outline(site, courseId),
    courseRoot: (site, courseId) => labs.setupRoot(site, courseId),
    storageRoot,
    // The reading view does not run command links: "Try it" comes back through the URI handler.
    linkBase: `${vscode.env.uriScheme}://${context.extension.id}`,
    log: (line) => output.appendLine(line),
  });
  const notesView = createNotesView({
    notes,
    focus,
    opened: (site, account, item) => void remember(site, account, item),
    who: (site) => tokens.account(site),
    endQuiz: () => quiz.end(),
    registerExamples: (folder) => labs.registerExamples(folder),
    showInfo,
    showError,
    log: (line) => output.appendLine(line),
  });
  context.subscriptions.push(focusItem, quiz.register(), notesView.register());
  try {
    // Before labs.resume(), so a resumed openLab cannot race the restore.
    await focus.restoreIfLeftOpen();
  } catch (error) {
    output.appendLine(
      `Could not restore the layout after focus mode: ${String(error)}`,
    );
  }
  syncLive();
  labs.updateRunnable();
  void labs.syncAll();
  void labs.flushAttempts();
  void labs.reaskChecking();
  // Sealed attempts that could not be sent yet are tried again every minute.
  const attemptsTimer = setInterval(() => {
    void (async () => {
      if ((await labs.pendingAttempts()) > 0) await labs.flushAttempts();
    })().catch(() => {});
  }, 60_000);
  context.subscriptions.push(
    { dispose: () => clearInterval(attemptsTimer) },
    provider,
    labs,
    decorationsChanged,
    { dispose: stopResults },
    pageSide,
    vscode.window.registerFileDecorationProvider({
      onDidChangeFileDecorations: decorationsChanged.event,
      provideFileDecoration: (uri) => {
        const found = decorationFor(uri.toString(), labResults);
        return (
          found &&
          new vscode.FileDecoration(
            found.badge,
            found.tooltip,
            found.color ? new vscode.ThemeColor(found.color) : undefined,
          )
        );
      },
    }),
    output,
    { dispose: () => live.stop() },
    vscode.workspace.onDidSaveTextDocument((doc) => labs.saved(doc.uri.fsPath)),
    treeView,
    { dispose: stopDescription },
    vscode.window.registerUriHandler({
      handleUri: async (uri) => {
        const parts = { path: uri.path, query: uri.query };
        // An "Open in VS Code" link must not clear the learner's screen unless the account really changed.
        if (parts.path === "/try") {
          // One example file, opened. Nothing else about the window changes.
          try {
            await deepLink.handleUri(parts);
          } catch (error) {
            showError(
              error instanceof Error ? error.message : "The link did not work.",
            );
          }
          return;
        }
        try {
          if (parts.path === "/open") {
            await deepLink.handleUri(parts);
          } else {
            await auth.handleUri(parts);
          }
        } catch (error) {
          showError(
            error instanceof Error ? error.message : "The link did not work.",
          );
        }
        model.refresh();
        syncLive();
        for (const site of sites.list())
          if (await accountWatch.changed(site)) accountChanged(site);
        void labs.syncAll();
        void labs.flushAttempts();
        if (parts.path !== "/open") await deepLink.resume();
      },
    }),
    {
      dispose: api.onSignedOut(({ site }) => {
        live.signedOut(site);
        accountWatch.handled(site, undefined);
        accountChanged(site);
      }),
    },
    // SecretStorage is shared by every window: a sign-in or sign-out elsewhere clears this window's screen too.
    context.secrets.onDidChange((e) => {
      const site = originOfKey(e.key);
      if (!site) return;
      void accountWatch.changed(site).then(async (moved) => {
        if (!moved) return;
        if (await tokens.account(site)) syncLive();
        else live.signedOut(site);
        accountChanged(site);
      });
    }),

    ...(fixedSite
      ? []
      : [
          vscode.commands.registerCommand(id("addSite"), addSite),
          vscode.commands.registerCommand(id("switchSite"), switchSite),
        ]),
    vscode.commands.registerCommand(id("signIn"), signIn),
    vscode.commands.registerCommand(id("getStarted"), () =>
      vscode.commands.executeCommand(
        "workbench.action.openWalkthrough",
        `${context.extension.id}#${id("start")}`,
      ),
    ),
    vscode.commands.registerCommand(id("makeFolder"), labs.makeFolder),
    vscode.commands.registerCommand(id("checkNode"), async () => {
      const node = await readNode();
      if (node.ready) showInfo(node.text);
      else await offerNode(node.text);
    }),
    vscode.commands.registerCommand(id("signOut"), signOut),

    vscode.commands.registerCommand(id("refresh"), () => {
      model.refresh();
      // A site that had live updates off is asked again.
      syncLive();
    }),
    vscode.commands.registerCommand(
      id("lockedInfo"),
      (text: string) => void vscode.window.showInformationMessage(text),
    ),
    vscode.commands.registerCommand(id("open"), openLessonRow),
    vscode.commands.registerCommand(id("setupCourse"), labs.setupCourse),
    vscode.commands.registerCommand(
      id("downloadSection"),
      labs.downloadSection,
    ),
    vscode.commands.registerCommand(id("openLab"), labs.openLab),
    vscode.commands.registerCommand(id("continue"), async () => {
      const site = sites.active();
      const action = site && (await continuing.click(site));
      if (!action) return showInfo(await continuing.nothingWords(site));
      await vscode.commands.executeCommand(id(action.command), action.args);
    }),
    vscode.commands.registerCommand(id("openQuiz"), (args: OpenArgs) =>
      quiz.openQuiz(args),
    ),
    vscode.commands.registerCommand(id("quizPick"), (index: unknown) =>
      quiz.pickKey(index),
    ),
    vscode.commands.registerCommand(id("quizRun"), () => quiz.runKey()),
    vscode.commands.registerCommand(id("openNotes"), (args: OpenArgs) =>
      notesView.openNotes(args),
    ),
    vscode.commands.registerCommand(id("runCheck"), labs.runCheck),
    vscode.commands.registerCommand(id("showOutput"), () => terminal.show()),
    vscode.commands.registerCommand(id("attempts"), () => strip.pickAttempt()),
    vscode.commands.registerCommand(id("enterFocus"), async () => {
      const file = vscode.window.activeTextEditor?.document.uri;
      const found =
        file?.scheme === "file"
          ? await labs.labForFile(file.fsPath)
          : undefined;
      if (found) {
        quiz.end();
        await focus.enter({
          folder: found.folder,
          files: Object.keys(found.state.files).map((f) =>
            join(found.folder, f),
          ),
        });
      }
    }),
    vscode.commands.registerCommand(id("showTips"), async () => {
      await tips.again();
      strip.redraw();
      quiz.redraw();
    }),
    vscode.commands.registerCommand(id("leaveFocus"), async () => {
      // Here, not where focus ends: restoring the layout after a reload is not the learner leaving.
      void tips.done("lessons").then(strip.redraw);
      quiz.end();
      await focus.leave();
    }),
    { dispose: () => terminal.dispose() },
    { dispose: () => quizTerminal.dispose() },
    markPort,
    labs.onCheckState((e) => {
      if (e.state.phase === "finished")
        checkMarks.finished({
          folder: e.state.folder,
          entry: e.state.entry,
          files: e.state.files,
          entryLine: e.state.entryLine,
          showHiddenInputs: e.state.showHiddenInputs,
          results: e.state.report.results,
        });
    }),
    vscode.commands.registerCommand(id("runFile"), labs.runFile),
    vscode.commands.registerCommand(id("reload"), () => panel.reload()),
    vscode.commands.registerCommand(id("showView"), () =>
      vscode.commands.executeCommand(
        `workbench.view.extension.${FLAVOUR.name}`,
      ),
    ),
  );
  follow.show();
  // After the commands are registered: a resumed request can run one of them.
  void labs.resume();
  // This window already had the practice folder open, and another one asked for a lab in it.
  context.subscriptions.push(
    vscode.window.onDidChangeWindowState((state) => {
      // The request can reach this window a moment after the focus does.
      if (state.focused) setTimeout(() => void labs.resume(), 1000);
    }),
  );
}

/** Set while activated, so deactivate can stop the learner's server. */
let myServer: MyServer | undefined;

export function deactivate(): void {
  myServer?.stop();
}
