import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

import * as vscode from "vscode";

import { createApi } from "./api.ts";
import { createAnswerDocs } from "./answer-docs.ts";
import { createAttemptDocs, type DocsLab } from "./attempt-docs.ts";
import { fetchAnswer } from "./lab-answer.ts";
import { createAttempts } from "./attempts.ts";
import { createCheckMarks } from "./check-marks.ts";
import { createMarksPort } from "./check-marks-port.ts";
import { createCheckTerminal, type TerminalLab } from "./check-terminal.ts";
import { columnOf, restoreFocusLeftOver } from "./focus-mode.ts";
import { createLazyTerminal } from "./lazy-terminal.ts";
import { createLabWidth, createShowStrip } from "./lab-width.ts";
import { createMyServer, type MyServer } from "./my-server.ts";
import { freePort } from "./run-check.ts";
import { createAuth } from "./auth.ts";
import { platformOf } from "./bridge-host.ts";
import { createDeepLink } from "./deeplink.ts";
import { openLesson } from "./open-lesson.ts";
import { createPassedLab } from "./passed-lab.ts";
import { createDiscovery } from "./discovery.ts";
import { FLAVOUR, id, siteFor } from "./flavour.ts";
import {
  createCheckLine,
  createLabResults,
  createPageSide,
  runStatusBar,
} from "./lab-results.ts";
import { createLabSetup } from "./lab-setup.ts";
import { LabFilesError } from "./lab-read.ts";
import { isFor } from "./lab-state.ts";
import {
  createSuiteStore,
  loadSealingKey,
  prefetchSuite,
} from "./lab-suite.ts";
import { createOutbox } from "./outbox.ts";
import { createLabs } from "./labs-commands.ts";
import {
  barActions,
  createLabsBar,
  labOpened,
  syncDescription,
  type LabsBar,
} from "./labs-bar-view.ts";
import { createLabsList } from "./labs-list.ts";
import { createMenuPicks } from "./menu-picks.ts";
import { createLive, type LiveStatus } from "./live.ts";
import { homeItem } from "./home-item.ts";
import { logoFile } from "./logo.ts";
import { finishUpdate } from "./old-window.ts";
import { OpenFileError, createFileOpener } from "./open-file.ts";
import { createPanel } from "./panel.ts";
import { createPendingSetup } from "./pending-setup.ts";
import { createWebviewView } from "./panel-view.ts";
import { createNotes } from "./notes.ts";
import { runAsNode } from "@veolms/code-checker";
import { createNodeCheck, type NodeCheck } from "./lab-run.ts";
import { HEADS_UP, NODE_LINK, nodeWords } from "./node-ready.ts";
import { cameBack, createToday } from "./practice-today.ts";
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
  // VS Code draws a webview view only once, so the list's view is registered here, trusted or not.
  const bar = createLabsBar({
    extensionUri: context.extensionUri,
    nonce: () => randomBytes(16).toString("hex"),
  });
  void finishUpdate(context.subscriptions); // not awaited: it may wait for a press
  context.subscriptions.push(
    bar.register(),
    whenTrusted(
      vscode.workspace,
      () => paused(bar),
      () => (started = start(context, bar)),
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
function paused(bar: LabsBar): vscode.Disposable {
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
    bar.use({
      read: async () => ({ kind: "paused" }),
      message: (m) => {
        if (m.type === "trust")
          void vscode.commands.executeCommand("workbench.trust.manage");
      },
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
async function start(
  context: vscode.ExtensionContext,
  bar: LabsBar,
): Promise<void> {
  const fixedSite = siteFor(FLAVOUR, {
    development: context.extensionMode === vscode.ExtensionMode.Development,
    devSite: process.env.VEOLMS_DEV_SITE,
  });
  const sites = new SiteList(context.globalState, fixedSite);
  // The list on screen is one site's: it goes before a press or Continue can pair it with another's.
  sites.onSwitch = bar.clear;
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
  // Whether each course is open in the list: the learner's own choice, on this computer.
  const courseOpen = {
    get: (courseId: string) =>
      context.globalState.get<boolean>(`courseOpen:${courseId}`),
    set: (courseId: string, open: boolean) =>
      context.globalState.update(`courseOpen:${courseId}`, open),
  };
  // Remembered for the account signed in now: the list and Continue read it back.
  const remember = createRemember({
    who: (site) => tokens.account(site),
    set: async (site, account, item) => {
      await lastOpened.set(site, account, item);
      // The list moves "You're here"; an opened lab's course unfolds.
      if (item.kind === "lab")
        await labOpened(item.courseId, courseOpen, bar.redraw);
      else bar.redraw();
    },
  });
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
  const askNode = createNodeCheck(execNode);
  const nodeFor = async (file: string): Promise<NodeCheck> => {
    const node = await askNode(file);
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
    if (site) today.ask(site);
    else today.clear();
    void drawHome(); // who is shown may have changed, whatever the read brings
  };
  const back = cameBack(vscode.window.state.focused);
  context.subscriptions.push(
    homeStatus,
    // A window left open overnight asks again when the learner comes back to it, not on every focus.
    vscode.window.onDidChangeWindowState((state) => {
      const site = sites.active();
      if (back(state.focused) && site && today.stale(site)) refreshToday();
    }),
  );
  const model = createTreeModel({
    loaded: passedLab.outline,
    sites,
    tokens,
    api,
    saved: createSavedOutlines(storageRoot),
    who: (site) => tokens.account(site),
  });
  const labsList = createLabsList({
    model,
    site: () => sites.active(),
    who: (site) => tokens.account(site),
    last: async (site) => {
      const account = await tokens.account(site);
      return account === undefined ? undefined : lastOpened.get(site, account);
    },
    opened: courseOpen,
  });
  const continuing = createContinue({
    who: (site) => tokens.account(site),
    last: lastOpened.get,
    bar: bar.courses,
    complete: bar.complete,
    outline: (site, courseId) => model.outline(site, courseId),
  });
  const describe = () =>
    void syncDescription(() => model.viewDescription(), bar.describe);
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
  const picks = createMenuPicks({
    site: () => sites.active(),
    who: (site) => tokens.account(site),
    courses: model.courses,
    outline: (site, courseId) => model.outline(site, courseId),
    pick: (items, title) =>
      vscode.window.showQuickPick(items, { title, matchOnDescription: true }),
    showInfo,
    showError,
  });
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
  // One check item beside it: Run's words win over the lab page's.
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
  // The Testing view's top play button does what Ctrl+Enter does, for the lab that owns the items; one check's runs that check.
  const markPort = createMarksPort(
    (picked, stop) => {
      const entry = checkMarks.entryFile();
      return entry
        ? labsRef.labs!.runCheck(vscode.Uri.file(entry), picked, stop)
        : Promise.resolve();
    },
    () => labsRef.labs?.haltCheck(),
  );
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
  const run = (command: string, ...args: unknown[]) =>
    vscode.commands.executeCommand(command, ...args);
  const labWidth = createLabWidth({
    state: context.globalState,
    run,
    zoom: () =>
      vscode.workspace.getConfiguration("window").get<number>("zoomLevel", 0),
    log: (line) => output.appendLine(line),
  });
  const showStrip = createShowStrip({
    run,
    size: () => strip.size(),
    widen: (size) => labWidth.widen(size),
  });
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
      // Set now, not when the editor's own look-up lands: the lab's buttons and keys depend on it.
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
    turnTo: (file) => strip.retarget(file),
    // A lab on screen ends a quiz: the strip is the lab's again.
    labShown: async () => {
      quiz.end();
      // Set now, not when the editor's own look-up lands: the lab's buttons and keys depend on it.
      await vscode.commands.executeCommand("setContext", id("inLab"), true);
      await showStrip();
    },
    suiteReady: (labKey) => stripRef.refresh?.(labKey),
    opening: bar.opening,
    opened: (site, account, item) => {
      // At once: the list as it was last read still has the lab before this one.
      if (item.assignmentId) bar.moveTo(item.assignmentId);
      void remember(site, account, item);
    },
    who: (site) => tokens.account(site),
    saveNotes: (args) => notes.save(args),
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
      checked: (run, some) => checkMarks.finished(run, some),
      edits: checkMarks.edits,
      streamLive,
      refreshStrip: (labKey) => stripRef.refresh?.(labKey),
      statusBar: runBar,
      reportResult: (lab, passed, total) => {
        if (passed === total) {
          refreshToday();
          // With the stream down nothing else tells the labs list: its tick and Continue would stay behind.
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
    onReady: (gap) => {
      model.streamUp(gap);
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

  const openDiff = async (
    left: vscode.Uri,
    right: vscode.Uri,
    title: string,
  ) => {
    await vscode.commands.executeCommand("vscode.diff", left, right, title);
  };
  const answerDocs = createAnswerDocs({
    scheme: `${FLAVOUR.name}-answer`,
    openDiff: async (answer, file, title) => {
      await openDiff(vscode.Uri.file(file), vscode.Uri.from(answer), title);
      // VS Code puts the cursor in the right side; theirs is the left. In one view there is no left to go to.
      if (
        vscode.workspace.getConfiguration("diffEditor").get("renderSideBySide")
      )
        await vscode.commands.executeCommand(
          "workbench.action.compareEditor.focusSecondarySide",
        );
    },
    pickFile: async (paths) =>
      vscode.window.showQuickPick(paths, {
        title: "Compare another file with the answer",
      }),
  });
  // Another account's answer is never left on screen.
  const dropAnswers = () => {
    answerDocs.clear();
    checkMarks.clear();
    stripRef.accountChanged?.();
    const tabs = vscode.window.tabGroups.all
      .flatMap((g) => g.tabs)
      .filter(
        (t) =>
          t.input instanceof vscode.TabInputTextDiff &&
          t.input.modified.scheme === answerDocs.scheme,
      );
    void vscode.window.tabGroups.close(tabs);
  };

  // Who each site had when this window last looked: a sign-in or sign-out in another window shows up here too.
  const accountWatch = createAccountWatch((site) => tokens.account(site));
  for (const site of sites.list()) void accountWatch.changed(site);
  /** What an account change clears, whichever window it happened in. */
  const accountChanged = (site: string) => {
    // The last account's numbers and labs are never shown beside the next one's name; another site's change leaves them.
    // Before the lab view is drawn again: it offers a lab from this list.
    if (site === sites.active()) {
      today.clear();
      bar.clear();
    }
    dropAnswers();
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
    if (!found) return [];
    const { site, assignmentId } = found.state;
    // Read from this computer with no website call, so the account is checked here: another's code is never shown or posted.
    if (!isFor(found.state, await api.account(site)))
      throw new LabFilesError(
        "This folder holds the work of another account. Open the lab from My labs to get your own.",
      );
    return labs.readLabFilesHere(found.folder, assignmentId);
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
    openDiff: (old, file, title) =>
      openDiff(vscode.Uri.from(old), vscode.Uri.file(file), title),
    pickFile: async (paths) =>
      vscode.window.showQuickPick(paths, {
        title: "Compare another file with your old try",
      }),
  });
  const strip = createStripView({
    media: vscode.Uri.joinPath(context.extensionUri, "media"),
    site: () => sites.active(),
    bar: bar.courses,
    barComplete: bar.complete,
    withOwn: continuing.withOwn,
    barShown: bar.visible,
    onVisibility: bar.onVisibility,
    cachedOutline: model.cachedOutline,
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
    nodeFor,
    tryChild: [context.asAbsolutePath("try-child.js")],
    listed: (lab) => checkMarks.listed(lab),
    fetchSuite: (site, assignmentId) =>
      prefetchSuite({ api, store: suites }, site, assignmentId),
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
    opened: (site, account, item) => void remember(site, account, item),
    who: (site) => tokens.account(site),
    endQuiz: () => quiz.end(),
    registerExamples: (folder) => labs.registerExamples(folder),
    showInfo,
    showError,
    log: (line) => output.appendLine(line),
  });
  context.subscriptions.push(quiz.register(), notesView.register());
  try {
    // Before labs.resume(), so a resumed openLab cannot race the restore.
    await restoreFocusLeftOver({
      commands: vscode.commands,
      state: context.globalState,
      tabs: {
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
    });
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
    labs,
    pageSide,
    output,
    { dispose: () => live.stop() },
    vscode.workspace.onDidSaveTextDocument((doc) => labs.saved(doc.uri.fsPath)),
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
    vscode.commands.registerCommand(id("open"), openLessonRow),
    vscode.commands.registerCommand(id("setupCourse"), async () => {
      const at = await picks.course("Set up a course");
      if (at) await labs.setupCourse(at.site, at.courseId);
    }),
    vscode.commands.registerCommand(id("downloadSection"), async () => {
      const at = await picks.section();
      if (at) await labs.downloadSection(at.site, at.courseId, at.sectionId);
    }),
    vscode.commands.registerCommand(id("openLab"), labs.openLab),
    vscode.commands.registerCommand(id("continue"), async () => {
      const site = sites.active();
      const action = site && (await continuing.click(site));
      if (!action) return showInfo(await continuing.nothingWords(site));
      await vscode.commands.executeCommand(id(action.command), action.args);
    }),
    vscode.commands.registerCommand(id("quizPick"), (index: unknown) =>
      quiz.pickKey(index),
    ),
    vscode.commands.registerCommand(id("quizRun"), () => quiz.runKey()),
    vscode.commands.registerCommand(
      id("openNotes"),
      async (args?: OpenArgs) => {
        // From the list's menu there is nothing to open yet: it is asked for.
        const picked = args?.kind === "notes" ? args : await picks.notes();
        if (picked) await notesView.openNotes(picked);
      },
    ),
    vscode.commands.registerCommand(id("runCheck"), labs.runCheck),
    vscode.commands.registerCommand(id("showOutput"), () => terminal.show()),
    vscode.commands.registerCommand(id("attempts"), () => strip.pickAttempt()),
    vscode.commands.registerCommand(id("showTips"), async () => {
      await tips.again();
      strip.redraw();
      quiz.redraw();
    }),
    { dispose: () => terminal.dispose() },
    { dispose: () => quizTerminal.dispose() },
    markPort,
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.contentChanges.length && e.document.uri.scheme === "file")
        checkMarks.edited(e.document.uri.fsPath);
    }),
    vscode.commands.registerCommand(id("runFile"), labs.runFile),
    vscode.commands.registerCommand(id("reload"), () => panel.reload()),
    vscode.commands.registerCommand(id("showView"), bar.show),
    // Every refresh (sign in or out, site switch, new progress) can change the list and who is shown.
    { dispose: model.onDidChange(bar.redraw) },
    // The lab view's Next, place and Continue come from the same courses.
    { dispose: model.onDidChange(strip.redraw) },
    { dispose: model.onDidChange(describe) },
    // Handed over last: a press in the list runs a command registered above.
    bar.use({
      read: labsList.read,
      saved: labsList.saved,
      message: barActions({
        site: () => sites.active(),
        toggle: labsList.toggle,
        redraw: bar.repaint,
        clear: bar.clear,
      }),
    }),
  );
  describe();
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
