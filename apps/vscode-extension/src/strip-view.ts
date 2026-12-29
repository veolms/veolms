import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as vscode from "vscode";

import type { EditorOutline } from "@veolms/contracts";

import { askThreadUrl, createAskSession, type PostKind } from "./ask.ts";
import type { Api } from "./api.ts";

import type { createAnswerDocs } from "./answer-docs.ts";
import type { createAttemptDocs, DocsLab } from "./attempt-docs.ts";
import type { Account, Attempts } from "./attempts.ts";
import { checkRow, checkRows, firstFailing } from "./check-rows.ts";
import { createClues, type CluesAt } from "./clues.ts";
import { FLAVOUR, id } from "./flavour.ts";
import { columnOf } from "./focus-mode.ts";
import { growSteps, isReading, STEP } from "./quiz-fit.ts";
import type { Size } from "./lab-width.ts";
import { createHelp, createNote, type fetchAnswer } from "./lab-answer.ts";
import { labPassed } from "./lab-help.ts";
import {
  attemptItem,
  beingChecked,
  emptyHtml,
  labHtml,
  passedHere,
  type LabModel,
} from "./lab-html.ts";
import { labLocations, META_DIR } from "./lab-layout.ts";
import { labShell, parseLabMessage, WAITS } from "./lab-page.ts";
import { LabFilesError } from "./lab-read.ts";
import { codeStamp, folderOf, type NodeCheck } from "./lab-run.ts";
import type { LabState } from "./lab-state.ts";
import type { LabSuite, SuiteStore } from "./lab-suite.ts";
import { UNREAD_COURSE } from "./last-opened.ts";
import { placeFile, sha256 } from "./local-fs.ts";
import {
  allPassed,
  continueInBar,
  labPlace,
  nextInBar,
  type BarCourse,
  type BarLab,
} from "./labs-list.ts";
import {
  parseQuizStripMessage,
  quizStripHtml,
  type QuizStripMessage,
  type QuizStripModel,
} from "./quiz-strip-html.ts";
import type { MyServer } from "./my-server.ts";
import { openAtClick, type At } from "./next-item.ts";
import { replyLines, sendRequest } from "./request-box.ts";
import { createRequestSession } from "./request-session.ts";
import type { RunState, StateEvent } from "./run-check.ts";
import type { TipId, Tips } from "./tips.ts";
import { tryKind } from "./try-example.ts";
import { runTry } from "./try-run.ts";

export interface StripDeps {
  /** The extension's media folder: the page's font, and all it may load. */
  media: vscode.Uri;
  /** The site the labs list shows. */
  site(): string | undefined;
  /** The courses of the labs list on the left, with their labs. */
  bar(): Promise<BarCourse[]>;
  /** No course is missing from `bar()`. */
  barComplete(): boolean;
  /** `bar()` with the last lab's course in it; undefined when that one cannot be read. */
  withOwn(site: string, courses: BarCourse[]): Promise<BarCourse[] | undefined>;
  /** The labs list is on screen. */
  barShown(): boolean;
  onVisibility(listener: () => void): vscode.Disposable;
  /** The course outline if already known; never asks the server. */
  cachedOutline(
    site: string,
    courseId: string,
  ): Promise<EditorOutline | undefined>;
  /** Saves the lab folder's unsaved files, as Run does first. */
  saveFiles(folder: string): Promise<void>;
  nonce(): string;
  /** The lab a file belongs to, if any. */
  labForFile(
    file: string,
  ): Promise<{ state: LabState; folder: string } | undefined>;
  suites: SuiteStore;
  attempts: Attempts;
  docs: ReturnType<typeof createAttemptDocs>;
  answerDocs: ReturnType<typeof createAnswerDocs>;
  onCheckState: StateEvent;
  /** False only while the live stream is reconnecting. */
  online(site: string): boolean;
  fetchAnswer(
    site: string,
    assignmentId: string,
  ): ReturnType<typeof fetchAnswer>;
  /** The course outline, asked for when none is known (the saved copy offline). */
  outline(site: string, courseId: string): Promise<EditorOutline | undefined>;
  /** The paths of the lab's own files, saved copy allowed offline. */
  labFiles(lab: DocsLab): Promise<string[]>;
  /** For what the class writes: the account, the clues and the posts. */
  api: Pick<Api, "get" | "post" | "account">;
  /** The lab's files with what is in them now. */
  labFileContents(lab: DocsLab): Promise<{ path: string; content: string }[]>;
  openExternal(url: string): void;
  /** The learner's own server, started from the "Send a request" box. */
  server: MyServer;
  /** The lab in view and its checks, for the Testing list. */
  listed(lab: {
    folder: string;
    entry: string;
    checks: { id: string; name: string }[];
  }): void;
  /** Downloads a lab's checks; false when that did not work. */
  fetchSuite(site: string, assignmentId: string): Promise<boolean>;
  /** What starts the learner's code for a try. */
  nodeFor(file: string): Promise<NodeCheck>;
  /** What node is started with for a try. */
  tryChild: string[];
  tips: Tips;
  log(line: string): void;
}

export const TASK_SCHEME = `${FLAVOUR.name}-task`;

/** What the drawn page's Next or Continue offered. */
type Offer = {
  site: string;
  courseId: string;
  lab: BarLab;
  /** The lab whose pass offered it; with no lab open, undefined. */
  labKey?: string;
  /** Who it was offered to, with no lab open. */
  who?: string;
};

const diffSettings = () => vscode.workspace.getConfiguration("diffEditor");

/** The Lab view on the right: task, Run, score, attempts. A quiz has its own view in the panel area. */
export function createStripView(deps: StripDeps) {
  let view: vscode.WebviewView | undefined;
  // A quiz has a panel tab of its own: VS Code titles a tab by its container, so the Lab tab cannot say Quiz.
  let quizView: vscode.WebviewView | undefined;
  // Set by a press on the panel's own Run button, until the run it began has asked.
  let pressed = false;
  /** The panel was already measured for this quiz. */
  let quizFitted = false;
  /** The panel's height as last read, and what the quiz made of it: given back when the quiz ends. */
  let panelHeight = 0;
  let grown: { steps: number; height: number } | undefined;
  /** The quiz question is on screen in its editor; growing the panel waits for it, so the two never fight over focus. */
  let questionShown: Promise<unknown> = Promise.resolve();
  let current: { state: LabState; folder: string; labKey: string } | undefined;
  const runStates = new Map<string, RunState>();
  const idle: RunState = { phase: "idle" };
  // The attempt looked at, with the account it was chosen under: another account's attempt of the same number is never taken for it.
  let viewing:
    { n: number; who: Account; attemptId: string | null } | undefined;
  // Why "See the answer" did nothing; shown only for the lab and account it was for.
  const note = createNote();
  // Who was signed in when each lab last reported: a win is never shown to another account.
  const ranUnder = new Map<string, Account>();
  const tasks = new Map<string, string>(); // hash -> statement
  let offered: Offer | undefined;
  /** The list of courses the last pass was drawn with, so a redraw does not lose its Next while reading again. */
  let listed:
    { labKey: string; courses: BarCourse[]; complete: boolean } | undefined;
  /** A try was picked from the title bar: the next draw goes to My tries. */
  let toTries = false;
  /** The lab whose checks could not be downloaded. */
  let unloaded: string | undefined;
  /** The lab whose outline was asked for because none was known: asked once. */
  let askedFor: string | undefined;
  /** The tip on the lab page as last drawn: what its × closes. */
  let tipShown: TipId | undefined;
  /** The tips about a failure that were shown: the next run is the end of them. */
  const leaveOnRun = new Set<TipId>();
  // The request box and the stop points of the learner's own server (vscode-free).
  const requests = createRequestSession({
    server: deps.server,
    send: async (port, input) =>
      replyLines(await sendRequest({ fetch }, port, input)),
    changed: () => void render(),
  });
  const clues = createClues({ api: deps.api, changed: () => void render() });
  // The clue and the question of each lab, written on the panel and sent only on Post.
  const session = (kind: PostKind) =>
    createAskSession({
      api: deps.api,
      changed: () => void render(),
      kind,
      shared: clues.add,
    });
  const posts = { clue: session("clue"), question: session("question") };
  /** The kind opened last: one that comes back because it was not sent waits behind it. */
  let onTop: PostKind = "question";
  /** The page being written on, if one is open. */
  const writing = (labKey: string, account: string) => {
    const under = onTop === "clue" ? "question" : "clue";
    for (const kind of [onTop, under] as const) {
      const entry = posts[kind].view(labKey, account);
      if (entry && !entry.closed) return { kind, entry, session: posts[kind] };
    }
    return undefined;
  };
  const closePosts = (labKey: string) => {
    posts.clue.close(labKey);
    posts.question.close(labKey);
  };
  /**
   * The lab's place on the site, for reading and posting about it. A lab may have been moved to
   * another lesson since it was set up. `assignmentId` only where the site keeps clues.
   */
  const postAt = (state: LabState, outline: EditorOutline | undefined) => {
    const lessonId =
      (outline && labLocations(outline).get(state.assignmentId)?.lesson.id) ??
      state.lessonId;
    return lessonId
      ? {
          site: state.site,
          courseId: state.courseId,
          lessonId,
          labId: state.assignmentId,
          ...(outline?.labPosts && { assignmentId: state.assignmentId }),
        }
      : undefined;
  };
  // The Lab page's newest width, and who is waiting for the first one.
  let pageSize: Size | undefined;
  const sizeWaiting = new Set<(size: Size) => void>();
  // The quiz view owns the model while a quiz is open.
  let quiz:
    { model: QuizStripModel; send(m: QuizStripMessage): void } | undefined;

  /** The compare a tab holds, if it is one of ours: with what, and the learner's own file in it. */
  function compareIn(
    tab: vscode.Tab | undefined,
  ): { with: "answer" | "try"; file: string } | undefined {
    if (!(tab?.input instanceof vscode.TabInputTextDiff)) return undefined;
    const { original, modified } = tab.input;
    if (modified.scheme === deps.answerDocs.scheme)
      return { with: "answer", file: original.fsPath };
    if (original.scheme === deps.docs.scheme)
      return { with: "try", file: modified.fsPath };
    return undefined;
  }
  const comparing = () =>
    compareIn(vscode.window.tabGroups.activeTabGroup.activeTab);

  const labFor = async (
    cur:
      { state: LabState; folder: string; labKey: string } | undefined = current,
  ): Promise<DocsLab | undefined> => {
    if (!cur) return;
    const suite = await deps.suites.read(cur.labKey);
    return {
      labKey: cur.labKey,
      folder: cur.folder,
      entry: cur.state.entry,
      versionId: suite?.versionId ?? cur.state.versionId,
      showHiddenInputs: suite?.settings.showHiddenInputs ?? false,
    };
  };

  const helpFor = (
    cur: { state: LabState; folder: string; labKey: string },
    who: Account,
  ) => {
    // Taken when the click starts: a sign-out while the answer is on its way cancels this compare.
    const since = deps.answerDocs.mark();
    return createHelp({
      fetchAnswer: () =>
        deps.fetchAnswer(cur.state.site, cur.state.assignmentId),
      writeState: (account, s) =>
        deps.suites.writeState(account, cur.labKey, s),
      compare: async (files, account) => {
        const lab = await labFor(cur);
        return (
          !!lab &&
          deps.answerDocs.compare(
            {
              labKey: lab.labKey,
              folder: lab.folder,
              entry: lab.entry,
              files: await deps.labFiles(lab),
            },
            files,
            account,
            since,
          )
        );
      },
      show: (text) => {
        note.set(cur.labKey, who, text);
        void render();
      },
      online: () => deps.online(cur.state.site),
      isCurrent: () => current?.labKey === cur.labKey,
    });
  };

  const placeOf = (cur: { state: LabState; labKey: string }): At => ({
    site: cur.state.site,
    courseId: cur.state.courseId,
    lessonId: cur.state.lessonId ?? "",
    assignmentId: cur.state.assignmentId,
  });
  const outlineOf = (at: { site: string; courseId: string }) =>
    deps.outline(at.site, at.courseId).catch(() => undefined);
  const knownOutline = (at: { site: string; courseId: string }) =>
    deps.cachedOutline(at.site, at.courseId).catch(() => undefined);
  /**
   * Looked up in the course as remembered, so a press opens with no request first (the site
   * itself refuses a locked lab). Read only when none is remembered, or without that lab.
   */
  async function inCourse<T>(
    at: { site: string; courseId: string },
    find: (outline: EditorOutline) => T | undefined,
  ): Promise<T | undefined> {
    const known = await knownOutline(at);
    const found = known && find(known);
    if (found) return found;
    const read = await outlineOf(at);
    return read && find(read);
  }
  const labArgs = (
    site: string,
    courseId: string,
    lab: { lessonId: string; assignmentId: string },
  ) => ({
    site,
    courseId,
    lessonId: lab.lessonId,
    assignmentId: lab.assignmentId,
  });
  const run = (command: string, args: unknown) =>
    vscode.commands.executeCommand(command, args);

  /** Previous or Next in the header. */
  function openNeighbour(
    cur: { state: LabState; labKey: string },
    side: "prev" | "next",
  ): Promise<boolean> {
    const at = placeOf(cur);
    return openAtClick({
      account: () => deps.attempts.who(cur.labKey),
      target: async () => {
        const lab = await inCourse(
          at,
          (o) => labPlace(o, cur.state.assignmentId)?.[side],
        );
        return lab && labArgs(at.site, at.courseId, lab);
      },
      still: () => current?.labKey === cur.labKey,
      executeCommand: run,
    });
  }

  /** The lab offered after a pass, or with no lab open. */
  function openOffered(offer: Offer): Promise<boolean> {
    const { site, courseId, lab, labKey } = offer;
    return openAtClick({
      account: () =>
        labKey ? deps.attempts.who(labKey) : deps.api.account(site),
      target: async () =>
        (await inCourse({ site, courseId }, (o) =>
          labLocations(o).get(lab.assignmentId),
        ))
          ? labArgs(site, courseId, lab)
          : undefined,
      // A win is never another account's.
      still: (who) =>
        current?.labKey === labKey &&
        (labKey
          ? ranUnder.get(labKey) === who &&
            passedHere(runStates.get(labKey) ?? idle, who === undefined)
          : who === offer.who),
      executeCommand: run,
    });
  }

  /** Where the clues of the lab on screen are, and who reads them; undefined where there are none. */
  async function cluesAt(cur: {
    state: LabState;
    labKey: string;
  }): Promise<CluesAt | undefined> {
    const [account, outline] = await Promise.all([
      deps.api.account(cur.state.site),
      knownOutline(placeOf(cur)),
    ]);
    const at = postAt(cur.state, outline);
    return account && at?.assignmentId
      ? { ...at, assignmentId: at.assignmentId, labKey: cur.labKey, account }
      : undefined;
  }

  /** The quiz page: only the quiz's own events draw it, so a lab-side change never wipes an unsent answer. */
  function renderQuiz(): void {
    if (quiz && quizView)
      quizView.webview.html = quizStripHtml(
        quiz.model,
        deps.nonce(),
        quizView.webview.cspSource,
      );
  }

  // Each lab render takes a number: one that finds a newer render asked for (or another lab on screen) when its waits end draws nothing.
  let renderGen = 0;
  /** The draw being read now, and the one that waits for it. */
  let reading: Promise<(() => Promise<void>) | undefined> | undefined;
  let queued: Promise<void> | undefined;

  /** One draw is read at a time and one waits, which reads what is newest then. */
  function render(): Promise<void> {
    const mine = ++renderGen;
    if (reading)
      return (queued ??= reading
        .catch(() => {})
        .then(() => {
          queued = undefined;
          return render();
        }));
    reading = paint(mine).finally(() => (reading = undefined));
    // The list of courses may be long in coming: it holds up no other draw.
    return reading.then((rest) => rest?.());
  }

  /** Draws into the lab view's page. What it returns is the slow part, where there is one. */
  async function paint(
    mine: number,
  ): Promise<(() => Promise<void>) | undefined> {
    if (!view) return;
    const webview = view.webview;
    const cur = current;
    // `lab` tells the page whose place to keep: another lab, or account, starts it anew.
    const draw = (lab: string, html: string) => {
      const tab = toTries ? "tries" : undefined;
      // What is posted to a hidden view is lost: its next page asks again.
      if (view?.visible) toTries = false;
      void webview.postMessage({ type: "draw", lab, html, tab });
    };
    if (!cur) {
      tipShown = undefined;
      const site = deps.site();
      const empty = (offer: Offer | undefined, words?: string) =>
        draw(
          "",
          emptyHtml(
            offer && { title: offer.lab.title },
            deps.barShown(),
            words,
          ),
        );
      // Up at once: the list may be long in coming.
      empty(
        offered && !offered.labKey && offered.site === site
          ? offered
          : undefined,
      );
      return async () => {
        const who = site ? await deps.api.account(site) : undefined;
        const courses = site ? await deps.withOwn(site, await deps.bar()) : [];
        const next = courses && continueInBar(courses);
        if (mine !== renderGen) return;
        offered = site && next ? { site, who, ...next } : undefined;
        empty(offered, courses ? undefined : UNREAD_COURSE);
      };
    }
    const at = placeOf(cur);
    // The tries and the server's counts are one account's: read under the one looked up for them.
    const ofAccount = async () => {
      const who = await deps.attempts.who(cur.labKey);
      const [attempts, known] = await Promise.all([
        deps.attempts.list(cur.labKey, who),
        who ? deps.suites.readState(who, cur.labKey) : undefined,
      ]);
      return { who, attempts, known };
    };
    const [suite, { who, attempts, known }, outline, me] = await Promise.all([
      deps.suites.read(cur.labKey),
      ofAccount(),
      knownOutline(at),
      deps.api.account(cur.state.site),
    ]);
    // The last wait is over: everything below reads the newest state and draws, or is dropped for a newer render.
    if (mine !== renderGen || current !== cur) return;
    // Another account is signed in now: the selection (and its Restore) is not theirs.
    if (viewing && viewing.who !== who) viewing = undefined;
    const runState: RunState = runStates.get(cur.labKey) ?? idle;
    // Another account's pass offers nothing.
    const win = ranUnder.get(cur.labKey) === who && passedHere(runState, !me);
    const help = suite
      ? {
          ...helpFor(cur, who).model({
            help: suite.help,
            hints: suite.hints,
            hintsAt: suite.hintsAt,
            attempts,
            known,
          }),
          note: note.get(cur.labKey, who),
        }
      : undefined;
    const failing =
      runState.phase === "finished" ? firstFailing(runState) : undefined;
    const page = me ? writing(cur.labKey, me) : undefined;
    const entry = page?.entry;
    const post = postAt(cur.state, outline);
    const may = post?.assignmentId ? outline?.labPosts : undefined;
    const tip = deps.tips.for({
      in: "lab",
      phase: runState.phase,
      runs: attempts.length,
      failed:
        runState.phase === "finished" &&
        checkRows(runState).some((r) => !r.passed),
      // A lab passed earlier has no tips either.
      win: win || beingChecked(runState) || labPassed(attempts, known),
      hintOpen: !!help?.hints.some((h) => h.body !== undefined),
    });
    tipShown = tip?.id;
    if (tip?.id === "wrong" || tip?.id === "hint") leaveOnRun.add(tip.id);
    const beside = comparing();
    const model: Omit<LabModel, "next" | "allDone"> = {
      help,
      compare: beside && {
        with: beside.with,
        sides: diffSettings().get("renderSideBySide", true),
      },
      tip,
      clues:
        may && (may.comments || may.questions)
          ? {
              ...clues.view(cur.labKey, me ?? ""),
              signedOut: !me,
              canClue: may.comments,
              canAsk: may.questions,
            }
          : undefined,
      ask: {
        canAsk: !may && !!failing && !!post,
        kind: page?.kind,
        open: !!entry,
        text: entry?.text ?? "",
        row:
          entry?.about.result &&
          checkRow(entry.about.result, entry.about.showHiddenInputs),
        files: entry?.about.files.map((f) => f.path),
        code: entry?.code,
        busy: entry?.busy,
        error: entry?.error,
        posted: entry?.posted,
      },
      request: suite && requests.view(cur.labKey, tryKind(suite)),
      kind: cur.state.kind,
      title:
        suite?.title ??
        (outline &&
          labLocations(outline).get(cur.state.assignmentId)?.lab.title) ??
        "",
      task: suite?.statement ?? "",
      noSuite: suite
        ? undefined
        : unloaded === cur.labKey
          ? "failed"
          : "loading",
      place: outline && labPlace(outline, cur.state.assignmentId),
      barShown: deps.barShown(),
      state: runState,
      checks: suite ? checksOf(suite).map((t) => t.name) : [],
      attempts,
      viewing: viewing?.n,
      showHiddenInputs: suite?.settings.showHiddenInputs,
      displayName: FLAVOUR.displayName,
      mac: process.platform === "darwin",
      signedOut: !me,
    };
    // The list is one site's: another's is neither shown for this lab nor kept.
    const ours = () => deps.site() === at.site;
    const show = (read: typeof listed) => {
      // Nor is a course that could not be loaded jumped past.
      const list =
        ours() &&
        (read?.complete || read?.courses.some((c) => c.id === at.courseId))
          ? read
          : undefined;
      const next = list && nextInBar(list.courses, at);
      offered = next && { site: at.site, labKey: cur.labKey, ...next };
      const allDone =
        list?.complete && !next
          ? allPassed(list.courses, cur.state.assignmentId)
          : undefined;
      draw(
        JSON.stringify([who, cur.labKey]),
        labHtml({ ...model, next, allDone }),
      );
    };
    show(win && listed?.labKey === cur.labKey ? listed : undefined);
    if (!outline && askedFor !== cur.labKey) {
      askedFor = cur.labKey;
      void outlineOf(at).then((read) => {
        if (read && current?.labKey === cur.labKey) return render();
      });
    }
    // The list is only needed after a pass, and may be a while coming: the result is already up.
    if (!win || !ours()) return;
    return async () => {
      const courses = await deps.bar();
      if (mine !== renderGen || current !== cur || !ours()) return;
      listed = { labKey: cur.labKey, courses, complete: deps.barComplete() };
      show(listed);
    };
  }

  function handleQuiz(raw: unknown): void {
    if (!quiz) return;
    const m = parseQuizStripMessage(raw, quiz.model);
    if (m?.type === "fit") {
      if (isReading(m.height)) panelHeight = m.height;
      if (quiz.model.kind === "question") void growQuizPanel(m.height, m.need);
    } else if (m) quiz.send(m);
  }

  /** VS Code has no way to set the panel's height. A shorter editor makes a taller panel, and unlike "Increase Current View Size" that does not depend on where the keyboard is. Once per quiz, only when a question is too tight. */
  async function growQuizPanel(height: number, need: number): Promise<void> {
    // A hidden or half-laid-out panel reads tiny: wait for a real reading.
    if (quizFitted || !isReading(height) || !quizView?.visible) return;
    quizFitted = true;
    const steps = growSteps(height, need);
    if (!steps) return;
    try {
      await questionShown;
      await press("workbench.action.decreaseViewHeight", steps);
      grown = {
        steps: (grown?.steps ?? 0) + steps,
        height: height + steps * STEP,
      };
    } catch {
      // A panel that stays short is not worth an error: the question still scrolls.
    }
  }

  async function press(command: string, times: number): Promise<void> {
    for (let i = 0; i < times; i++)
      await vscode.commands.executeCommand(command);
  }

  /** The quiz is over: the code gets its room back, unless the learner has moved the edge since. */
  function shrinkQuizPanel(): void {
    const was = grown;
    grown = undefined;
    if (was && Math.abs(panelHeight - was.height) < STEP / 2)
      press("workbench.action.increaseViewHeight", was.steps).catch(() => {});
  }

  /** Shows an attempt's rows, and its code beside the code now. */
  async function lookAt(
    lab: DocsLab,
    n: number,
    showTries = false,
  ): Promise<void> {
    const who = await deps.attempts.who(lab.labKey);
    const attemptId =
      (await deps.attempts.list(lab.labKey, who)).find((a) => a.n === n)
        ?.attemptId ?? null;
    viewing = { n, who, attemptId };
    toTries ||= showTries;
    closePosts(lab.labKey);
    await render();
    await deps.docs.compare(lab, n, who);
  }

  // Under way: a draw from elsewhere frees the button early, and a second press must still do nothing.
  const doing = new Set<string>();
  async function once(key: string, work: () => Promise<void>): Promise<void> {
    if (doing.has(key)) return;
    doing.add(key);
    try {
      await work();
    } finally {
      doing.delete(key);
    }
  }

  async function handle(raw: unknown): Promise<void> {
    const type = (raw as { type?: unknown } | null)?.type;
    try {
      await act(raw, type);
    } finally {
      // The page shows these as taken until a draw, however they ended.
      if (typeof type === "string" && Object.hasOwn(WAITS, type))
        await render();
    }
  }

  async function act(raw: unknown, type: unknown): Promise<void> {
    // Sent by every page, also one with no lab on it.
    const sent = parseLabMessage(raw, [], 0);
    if (sent?.type === "size") {
      pageSize = { width: sent.width, windowWidth: sent.windowWidth };
      for (const tell of sizeWaiting) tell(pageSize);
      sizeWaiting.clear();
      return;
    }
    // The page is new: VS Code makes it again after it was hidden.
    if (sent?.type === "ready") return render();
    if (sent?.type === "labs") {
      await vscode.commands.executeCommand(
        deps.barShown() ? "workbench.action.closeSidebar" : id("showView"),
      );
      return;
    }
    if (sent?.type === "continue") {
      if (offered) await openOffered(offered);
      return;
    }
    if (!current) return;
    // Only a press that names a try needs the tries read: typing reads nothing.
    const known =
      type === "compare" || type === "restore"
        ? (await deps.attempts.list(current.labKey)).map((a) => a.n)
        : [];
    const run = runStates.get(current.labKey);
    // The rows a press can name: the results box always shows the newest run, also beside an old try.
    const rows = run?.phase === "finished" ? checkRows(run) : undefined;
    const m = parseLabMessage(raw, known, rows?.length ?? 0);
    if (!m) return;
    if (m.type === "tipClose") {
      if (tipShown) await deps.tips.done(tipShown);
      await render();
    } else if (m.type === "draft") {
      requests.draft(current.labKey, m.input, m.open);
    } else if (m.type === "load" || m.type === "clues") {
      if (m.type === "load" && m.id !== "clues") return clues.replies(m.id);
      const at = await cluesAt(current);
      if (at) await clues.load(at, m.type === "clues");
    } else if (m.type === "replies" || m.type === "like") {
      await clues[m.type](m.id);
    } else if (m.type === "replyText") {
      clues.draft(m.id, m.text);
    } else if (m.type === "reply") {
      await clues.reply(m.id);
    } else if (m.type === "ask" || m.type === "clue") {
      const cur = current;
      const kind = m.type === "clue" ? "clue" : "question";
      const result =
        kind === "question" && run?.phase === "finished"
          ? firstFailing(run)
          : undefined;
      const account = await deps.api.account(cur.state.site);
      const at = postAt(cur.state, await knownOutline(placeOf(cur)));
      // A site without clues takes a question about a failing check only.
      if (!account || !at || !(at.assignmentId || result)) return;
      // The lab's files may not be readable: the post still opens, and says why its code is missing.
      let files: { path: string; content: string }[] = [];
      let unreadable: string | undefined;
      const lab = await labFor(cur);
      if (!lab) return;
      try {
        files = await deps.labFileContents(lab);
      } catch (error) {
        if (!(error instanceof LabFilesError)) throw error;
        unreadable = `${error.message} Your ${kind} goes without it.`;
      }
      onTop = kind;
      posts[kind].begin(
        cur.labKey,
        account,
        {
          labTitle: (await deps.suites.read(cur.labKey))?.title ?? "",
          attempt: run?.phase === "finished" ? run.attempt.n : 1,
          result,
          showHiddenInputs: lab.showHiddenInputs,
          files: files.map(({ path, content }) => ({ path, content })),
        },
        unreadable,
      );
    } else if (m.type === "askText") {
      const me = await deps.api.account(current.state.site);
      if (me)
        writing(current.labKey, me)?.session.edit(current.labKey, me, {
          text: m.text,
        });
    } else if (m.type === "askCode") {
      const me = await deps.api.account(current.state.site);
      if (me)
        writing(current.labKey, me)?.session.edit(current.labKey, me, {
          code: m.on,
        });
    } else if (m.type === "askSend") {
      const { labKey, state } = current;
      const me = await deps.api.account(state.site);
      const at = postAt(state, await knownOutline(placeOf(current)));
      if (me && at) await writing(labKey, me)?.session.post(labKey, me, at);
    } else if (m.type === "askClose") {
      const { labKey, state } = current;
      const me = await deps.api.account(state.site);
      const page = me ? writing(labKey, me) : undefined;
      if (page) page.session.close(labKey);
      else closePosts(labKey);
    } else if (m.type === "askOpen") {
      const me = await deps.api.account(current.state.site);
      const thread = me ? writing(current.labKey, me)?.entry.posted : undefined;
      const outline = await outlineOf(placeOf(current));
      const lessonId = postAt(current.state, outline)?.lessonId;
      const lesson = outline?.sections
        .flatMap((x) => x.lessons)
        .find((l) => l.id === lessonId);
      if (thread && outline && lesson)
        deps.openExternal(
          askThreadUrl(
            current.state.site,
            outline.course.slug,
            lesson.slug,
            thread,
          ),
        );
    } else if (m.type === "serverStop") {
      requests.stop();
    } else if (m.type === "refused" || m.type === "send") {
      const { labKey, folder, state } = current;
      const suite = await deps.suites.read(labKey);
      if (!suite) return;
      const kind = tryKind(suite);
      const input = m.type === "send" ? m.input : undefined;
      // The entry comes from the server: it must lie inside the lab folder, as for Run.
      if (!folderOf(join(folder, state.entry), [folder])) {
        note.set(
          labKey,
          await deps.attempts.who(labKey),
          "This lab's entry file is outside its folder.",
        );
        return render();
      }
      if (kind.kind !== "server")
        return requests.tryIt(labKey, input, async (typed) => {
          const [, node] = await Promise.all([
            deps.saveFiles(folder),
            deps.nodeFor(join(folder, state.entry)),
          ]);
          return node.ok
            ? runTry(
                {
                  ...node,
                  folder,
                  entry: state.entry,
                  child: deps.tryChild,
                },
                kind,
                typed,
              )
            : { ok: false, words: node.message };
        });
      if (!input) return requests.send(labKey, undefined);
      await requests.send(labKey, input, {
        folder,
        entry: state.entry,
        save: () => deps.saveFiles(folder),
        code: () => codeStamp(folder),
      });
    } else if (m.type === "answer") {
      const cur = current;
      await once(`${cur.labKey}\nanswer`, async () => {
        note.clear();
        await helpFor(cur, await deps.attempts.who(cur.labKey)).click();
      });
    } else if (m.type === "prev" || m.type === "next") {
      await openNeighbour(current, m.type);
    } else if (m.type === "run") {
      viewing = undefined;
      note.clear();
      pressed = true;
      try {
        await vscode.commands.executeCommand(
          id("runCheck"),
          vscode.Uri.file(join(current.folder, current.state.entry)),
        );
      } finally {
        pressed = false;
      }
    } else if (m.type === "task") {
      const suite = await deps.suites.read(current.labKey);
      const hash = sha256(current.labKey);
      tasks.set(hash, suite?.statement ?? "");
      await vscode.commands.executeCommand(
        "markdown.showPreview",
        vscode.Uri.from({ scheme: TASK_SCHEME, path: `/${hash}/Task.md` }),
      );
    } else if (m.type === "jump") {
      const at = rows?.[m.n]?.at;
      if (run?.phase !== "finished" || !at) return;
      const file = join(run.folder, at.file);
      // The file's name comes from the server: it must lie inside the lab folder.
      if (!folderOf(file, [run.folder])) return;
      await showFile(current.labKey, file, {
        viewColumn: columnOf(file, vscode.window.tabGroups.all),
        selection: new vscode.Range(at.line - 1, 0, at.line - 1, 0),
      });
    } else if (m.type === "compare") {
      const lab = await labFor();
      if (lab) await lookAt(lab, m.n);
    } else if (m.type === "link") {
      // The address is the run's own, never one from the page.
      if (run?.phase === "stopped" && run.link) deps.openExternal(run.link.url);
    } else if (m.type === "restore") {
      const lab = await labFor();
      if (!lab) return;
      await once(`${lab.labKey}\nrestore`, async () => {
        // Only what was chosen, for the account it was chosen under; a stale click writes nothing.
        const chosen = viewing?.n === m.n ? viewing : undefined;
        if (chosen)
          await deps.docs.restore(lab, m.n, {
            who: chosen.who,
            attemptId: chosen.attemptId,
          });
        await toCode(lab.labKey, lab.folder, lab.entry);
      });
    } else if (m.type === "back")
      await toCode(current.labKey, current.folder, current.state.entry);
    else if (m.type === "sides") {
      // The settings VS Code's own compare menu changes.
      const sides = !diffSettings().get("renderSideBySide", true);
      const set = (name: string, value: boolean) =>
        diffSettings().update(name, value, vscode.ConfigurationTarget.Global);
      await set("renderSideBySide", sides);
      if (sides && diffSettings().get("useInlineViewWhenSpaceIsLimited"))
        await set("useInlineViewWhenSpaceIsLimited", false);
      const { tabGroups } = vscode.window;
      const tab = tabGroups.activeTabGroup.activeTab;
      // VS Code keeps the left side's long lines cut off after its one view: opened anew, both sides wrap.
      if (sides && compareIn(tab)) {
        const { original, modified } = tab!.input as vscode.TabInputTextDiff;
        const viewColumn = tab!.group.viewColumn;
        // Saved first, as in toCode.
        await deps.saveFiles(current.folder);
        await tabGroups.close([tab!]);
        await vscode.commands.executeCommand(
          "vscode.diff",
          original,
          modified,
          tab!.label,
          { viewColumn },
        );
      }
      await render();
    }
  }

  /** Opens a file of the lab; one that is gone is said on the panel until it opens again. */
  async function showFile(
    labKey: string,
    file: string,
    options?: vscode.TextDocumentShowOptions,
  ): Promise<void> {
    const goneWords = "That file is not there any more.";
    try {
      await vscode.window.showTextDocument(vscode.Uri.file(file), options);
    } catch (error) {
      deps.log(`Could not open ${file}: ${String(error)}`);
      note.set(labKey, await deps.attempts.who(labKey), goneWords);
      await render();
      return;
    }
    // Only when those words are up.
    if (note.get(labKey, await deps.attempts.who(labKey)) === goneWords) {
      note.clear();
      await render();
    }
  }

  /** Out of the answer or an old try, to the learner's own file. */
  async function toCode(
    labKey: string,
    folder: string,
    entry: string,
  ): Promise<void> {
    viewing = undefined;
    const { tabGroups } = vscode.window;
    const file = comparing()?.file ?? join(folder, entry);
    // Saved first: closing a compare with unsaved code in it would ask what to do with it.
    await deps.saveFiles(folder);
    await tabGroups.close(
      tabGroups.all.flatMap((g) => g.tabs).filter((tab) => compareIn(tab)),
    );
    await render();
    await showFile(labKey, file, {
      viewColumn: columnOf(file, tabGroups.all),
    });
  }

  async function retarget(file: string): Promise<void> {
    const found = await deps.labForFile(file);
    if (!found) return;
    const { site, assignmentId } = found.state;
    const labKey = `${site}|${assignmentId}`;
    const moved = current?.labKey !== labKey;
    if (moved) {
      viewing = undefined;
      toTries = false;
      note.clear();
      clues.clear();
      requests.retarget();
    }
    current = { ...found, labKey };
    void list();
    // Opening the lab again after a failed download tries once more.
    await Promise.all([render(), (moved || unloaded === labKey) && getSuite()]);
  }

  /** A lab opened from the Explorer may not have its checks here yet. */
  async function getSuite(): Promise<void> {
    const cur = current;
    if (!cur || (await deps.suites.read(cur.labKey))) return;
    const { site, assignmentId } = cur.state;
    if (unloaded === cur.labKey) {
      unloaded = undefined;
      void render(); // loading again
    }
    const got = await deps.fetchSuite(site, assignmentId);
    if (current?.labKey !== cur.labKey) return;
    if (got) void list();
    else unloaded = cur.labKey;
    await render();
  }

  /** The file on screen, if it is one of a lab's. */
  async function retargetActive(): Promise<void> {
    const file = vscode.window.activeTextEditor?.document.uri;
    if (file?.scheme === "file") await retarget(file.fsPath);
  }

  const checksOf = (suite: LabSuite): { id: string; name: string }[] =>
    suite.tests.format === "cases" ? suite.tests.cases : suite.tests.tests;

  /** The Testing list has the lab's checks as soon as they are known, also with this panel closed. */
  async function list(): Promise<void> {
    const cur = current;
    const suite = cur && (await deps.suites.read(cur.labKey));
    if (!cur || current !== cur) return;
    deps.listed({
      folder: cur.folder,
      entry: cur.state.entry,
      // Not here yet: an empty list, never the last lab's.
      checks: suite
        ? checksOf(suite).map(({ id, name }) => ({ id, name }))
        : [],
    });
  }

  async function resolve(v: vscode.WebviewView): Promise<void> {
    view = v;
    v.webview.options = {
      enableScripts: true,
      localResourceRoots: [deps.media],
    };
    v.webview.onDidReceiveMessage((m: unknown) =>
      handle(m).catch((error) =>
        deps.log(`The panel could not finish that: ${String(error)}`),
      ),
    );
    v.onDidDispose(() => (view = undefined));
    // Set once: from here on what is inside is drawn into it.
    v.webview.html = labShell({
      nonce: deps.nonce(),
      csp: v.webview.cspSource,
      font: v.webview
        .asWebviewUri(vscode.Uri.joinPath(deps.media, "manrope-core.woff2"))
        .toString(),
    });
    await retargetActive();
    await render();
  }

  async function resolveQuiz(v: vscode.WebviewView): Promise<void> {
    quizView = v;
    v.webview.options = { enableScripts: true, localResourceRoots: [] };
    v.webview.onDidReceiveMessage((m: unknown) => handleQuiz(m));
    v.onDidDispose(() => {
      if (quizView === v) quizView = undefined;
    });
    renderQuiz();
  }

  /** The history button: a past attempt, picked from a list, newest first. */
  async function pickAttempt(): Promise<void> {
    const cur = current;
    if (!cur) {
      await vscode.window.showInformationMessage("Open a lab first.");
      return;
    }
    const who = await deps.attempts.who(cur.labKey);
    const items = (await deps.attempts.list(cur.labKey, who)).map((a) => ({
      ...attemptItem(a),
      n: a.n,
    }));
    const picked = await vscode.window.showQuickPick(items, {
      title: "Your tries",
      ...(!items.length && {
        placeHolder: "No tries yet. Press Run.",
      }),
    });
    const lab = await labFor(cur);
    if (!picked || !lab) return;
    // The list was for the lab and the account on screen then.
    if ((await deps.attempts.who(cur.labKey)) !== who) return;
    if (current?.labKey !== cur.labKey) return;
    // Up first: the panel may be closed.
    await vscode.commands.executeCommand(`${id("strip")}.focus`);
    await lookAt(lab, picked.n, true);
  }

  return {
    retarget,
    pickAttempt,
    /** The Lab page's width; a page still loading is waited for, two seconds at most. */
    size(): Promise<Size | undefined> {
      if (pageSize) return Promise.resolve(pageSize);
      return new Promise((done) => {
        const tell = (size: Size | undefined) => {
          clearTimeout(timer);
          done(size);
        };
        const timer = setTimeout(() => {
          sizeWaiting.delete(tell);
          tell(undefined);
        }, 2000);
        sizeWaiting.add(tell);
      });
    },
    redraw: () => void render(),
    /** Whether the run starting now was pressed in the panel, so the keyboard is there. Asked once per run. */
    pressedRun(): boolean {
      const here = pressed && !!view?.visible;
      pressed = false;
      return here;
    },
    /** The account changed: a refusal shown for the old one must not come back. */
    accountChanged: () => {
      requests.accountChanged();
      note.clear();
      clues.clear();
      ranUnder.clear();
      offered = undefined;
      listed = undefined;
      toTries = false;
      askedFor = undefined;
      void list();
      void render();
      void getSuite();
    },
    /** The quiz page, until `endQuiz`; `send` gets what the learner pressed. */
    showQuiz(
      model: QuizStripModel,
      send: (m: QuizStripMessage) => void,
      /** Settles once the question is open in its editor. */
      shown: Promise<unknown> = Promise.resolve(),
    ): void {
      // Another quiz opens with its opening line: its questions are measured anew.
      if (model.kind === "message") quizFitted = false;
      quiz = { model, send };
      questionShown = shown;
      renderQuiz();
    },
    /** The quiz is over. */
    endQuiz(): void {
      if (!quiz) return;
      quiz = undefined;
      quizFitted = false;
      shrinkQuizPanel();
      void render();
    },
    /** Run starts the lab's program: the learner's own server must be down. */
    beforeProgram: () => requests.check(),
    /** Our terminal was closed. */
    terminalClosed: () => requests.terminalClosed(),
    /** The lab's checks arrived: show them if that lab is the one on screen. */
    refresh(labKey: string): void {
      if (current?.labKey !== labKey) return;
      void list();
      void render();
    },
    /** Register everything with VS Code. */
    register(): vscode.Disposable {
      // The file open since the last time: no event comes for it.
      void retargetActive();
      const changed = deps.onCheckState(({ labKey, state }) => {
        runStates.set(labKey, state);
        // A finished check moves only a count, which this page does not show: nothing to draw.
        if (state.phase === "running" && state.done > 0) return;
        if (state.phase === "running") {
          closePosts(labKey); // the results come where the question was being written
          void deps.tips.done("run");
          for (const tip of leaveOnRun) void deps.tips.done(tip);
          leaveOnRun.clear();
        }
        if (state.phase === "running" || state.phase === "stopped")
          viewing = undefined;
        if (current?.labKey === labKey) void render();
        // Only the run start says whose run it is: a late event after a sign-in switch must not stamp the new account.
        if (state.phase === "running")
          void deps.attempts.who(labKey).then((w) => {
            ranUnder.set(labKey, w);
            if (current?.labKey === labKey) void render();
          });
      });
      // A compare came on screen or left it: the bar above the task follows.
      let was = comparing()?.with;
      const seen = () => {
        const now = comparing()?.with;
        if (now === was) return;
        was = now;
        void render();
      };
      return vscode.Disposable.from(
        changed,
        deps.onVisibility(() => void render()),
        { dispose: deps.server.onChange(() => void render()) },
        vscode.window.registerWebviewViewProvider(id("strip"), {
          resolveWebviewView: (v) => resolve(v),
        }),
        vscode.window.registerWebviewViewProvider(id("quizStrip"), {
          resolveWebviewView: (v) => resolveQuiz(v),
        }),
        vscode.workspace.registerTextDocumentContentProvider(TASK_SCHEME, {
          provideTextDocumentContent: (uri) =>
            tasks.get(uri.path.split("/")[1] ?? "") ?? "",
        }),
        vscode.workspace.registerTextDocumentContentProvider(deps.docs.scheme, {
          provideTextDocumentContent: (uri) => deps.docs.text(uri.path),
        }),
        vscode.workspace.registerTextDocumentContentProvider(
          deps.answerDocs.scheme,
          {
            provideTextDocumentContent: (uri) => deps.answerDocs.text(uri.path),
          },
        ),
        vscode.window.tabGroups.onDidChangeTabs(seen),
        vscode.window.tabGroups.onDidChangeTabGroups(seen),
        vscode.workspace.onDidChangeConfiguration((e) => {
          if (e.affectsConfiguration("diffEditor")) void render();
        }),
        vscode.window.onDidChangeActiveTextEditor((e) => {
          if (e?.document.uri.scheme === "file")
            void retarget(e.document.uri.fsPath);
        }),
      );
    },
  };
}

/** Writes a restored file inside the lab folder only (placeFile checks links out of it). */
export async function writeInsideLab(
  folder: string,
  path: string,
  content: string,
): Promise<void> {
  const parts = path.split(/[\\/]/);
  if (
    parts.some(
      (p) =>
        p === ".." || p === "" || p.toLowerCase() === META_DIR.toLowerCase(),
    )
  )
    throw new Error("That file would be outside the lab folder.");
  await writeFile(await placeFile(folder, parts), content, "utf8");
}
