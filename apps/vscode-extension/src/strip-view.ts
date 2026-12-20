import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as vscode from "vscode";

import type { EditorOutline } from "@veolms/contracts";

import type { createAnswerDocs } from "./answer-docs.ts";
import type { createAttemptDocs, DocsLab } from "./attempt-docs.ts";
import type { Account, Attempts } from "./attempts.ts";
import { FLAVOUR, id } from "./flavour.ts";
import { createHelp, createNote, type fetchAnswer } from "./lab-answer.ts";
import { META_DIR } from "./lab-layout.ts";
import type { LabState } from "./lab-state.ts";
import type { LabSuite, SuiteStore } from "./lab-suite.ts";
import { placeFile, sha256 } from "./local-fs.ts";
import {
  parseQuizStripMessage,
  quizStripHtml,
  type QuizStripMessage,
  type QuizStripModel,
} from "./quiz-strip-html.ts";
import type { MyServer } from "./my-server.ts";
import { isWin, nextAtClick, winModel, type At } from "./next-item.ts";
import {
  replyLines,
  sendFor,
  sendRequest,
  type RequestInput,
} from "./request-box.ts";
import type { RunState, StateEvent } from "./run-check.ts";
import {
  parseStripMessage,
  plainTask,
  stripHtml,
  type StripMessage,
} from "./strip-html.ts";

export interface StripDeps {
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
  /** The course outline (the saved copy offline), for "Next lab". */
  outline(site: string, courseId: string): Promise<EditorOutline | undefined>;
  /** The paths of the lab's own files, saved copy allowed offline. */
  labFiles(lab: DocsLab): Promise<string[]>;
  /** The learner's own server, started from the "Send a request" box. */
  server: MyServer;
}

const KINDS = { node: "Node.js", function: "JavaScript function" } as const;
export const TASK_SCHEME = `${FLAVOUR.name}-task`;

/** The small view in the panel area: task, Run & check, score, attempts. */
export function createStripView(deps: StripDeps) {
  let view: vscode.WebviewView | undefined;
  // A quiz has a panel tab of its own: VS Code titles a tab by its container, so the Lab tab cannot say Quiz.
  let quizView: vscode.WebviewView | undefined;
  let current: { state: LabState; folder: string; labKey: string } | undefined;
  const runStates = new Map<string, RunState>();
  // The attempt looked at, with the account it was chosen under: another account's attempt of the same number is never taken for it.
  let viewing:
    { n: number; who: Account; attemptId: string | null } | undefined;
  // Why "See the answer" did nothing; shown only for the lab and account it was for.
  const note = createNote();
  // Who was signed in when each lab last reported: a win is never shown to another account.
  const ranUnder = new Map<string, Account>();
  const tasks = new Map<string, string>(); // hash -> statement
  // What was typed in each lab's request box, and the last reply, kept across redraws.
  const requests = new Map<
    string,
    RequestInput & { reply?: string[]; busy?: boolean }
  >();
  const requestOf = (labKey: string) =>
    requests.get(labKey) ?? { method: "GET" as const, path: "/", body: "" };
  // While a quiz is open its tab shows it and the lab's tab is gone; the quiz view owns the model.
  let quiz:
    { model: QuizStripModel; send(m: QuizStripMessage): void } | undefined;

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
  ) =>
    createHelp({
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

  const placeOf = (cur: { state: LabState; labKey: string }): At => ({
    site: cur.state.site,
    courseId: cur.state.courseId,
    lessonId: cur.state.lessonId ?? "",
    assignmentId: cur.state.assignmentId,
  });
  const outlineOf = (at: At) =>
    deps.outline(at.site, at.courseId).catch(() => undefined);

  async function render(): Promise<void> {
    if (quiz) {
      if (quizView)
        quizView.webview.html = quizStripHtml(
          quiz.model,
          deps.nonce(),
          quizView.webview.cspSource,
        );
      return;
    }
    if (!view) return;
    const webview = view.webview;
    if (!current) {
      webview.html = `<!doctype html><html><body style="font:var(--vscode-font-size) var(--vscode-font-family);color:var(--vscode-descriptionForeground);padding:16px">Open a lab file to see its task.</body></html>`;
      return;
    }
    const suite: LabSuite | undefined = await deps.suites.read(current.labKey);
    const who = await deps.attempts.who(current.labKey);
    // Another account is signed in now: the selection (and its Restore) is not theirs.
    if (viewing && viewing.who !== who) viewing = undefined;
    const attempts = await deps.attempts.list(current.labKey, who);
    const known = who
      ? await deps.suites.readState(who, current.labKey)
      : undefined;
    const runState: RunState = runStates.get(current.labKey) ?? {
      phase: "idle",
    };
    const at = placeOf(current);
    // No win without a lesson (Next needs one), another account, or a verdict that is not a win.
    const { win, next } =
      current.state.lessonId &&
      ranUnder.get(current.labKey) === who &&
      isWin(runState)
        ? winModel(runState, await outlineOf(at), at)
        : { win: false, next: undefined };
    const help = suite
      ? {
          ...helpFor(current, who).model({
            help: suite.help,
            hints: suite.hints,
            attempts,
            known,
          }),
          note: note.get(current.labKey, who),
        }
      : undefined;
    const srv = deps.server.state();
    const mine = srv.running && srv.labKey === current.labKey;
    const req = requestOf(current.labKey);
    webview.html = stripHtml(
      {
        help,
        request:
          current.state.kind === "node"
            ? {
                ...req,
                running: mine,
                ...(mine ? { listening: srv.listening, port: srv.port } : {}),
                note: srv.note,
              }
            : undefined,
        kind: KINDS[current.state.kind],
        position: suite?.position
          ? `Lab ${suite.position.index} of ${suite.position.count}`
          : undefined,
        title: suite?.title ?? "",
        task: plainTask(suite?.statement ?? ""),
        win,
        next: next && { title: next.title },
        state: runState,
        attempts,
        viewing: viewing?.n,
        displayName: FLAVOUR.displayName,
      },
      deps.nonce(),
      webview.cspSource,
    );
  }

  function handleQuiz(raw: unknown): void {
    if (!quiz) return;
    const m = parseQuizStripMessage(raw, quiz.model);
    if (m) quiz.send(m);
  }

  async function handle(raw: unknown): Promise<void> {
    if (!current) return;
    const m = parseStripMessage(
      raw,
      (await deps.attempts.list(current.labKey)).map((a) => a.n),
    );
    if (!m) return;
    const lab = await labFor();
    if (!lab) return;
    if (m.type === "draft") {
      requests.set(current.labKey, {
        ...requestOf(current.labKey),
        ...m.input,
      });
    } else if (m.type === "serverStart") {
      if (current.state.kind === "node")
        void deps.server.start({
          labKey: current.labKey,
          folder: current.folder,
          entry: current.state.entry,
        });
    } else if (m.type === "serverStop") {
      deps.server.stop();
    } else if (m.type === "send") {
      const cur = current;
      const srv = deps.server.state();
      const port =
        srv.labKey === cur.labKey ? sendFor(srv, m.input) : undefined;
      if (port === undefined) return render();
      requests.set(cur.labKey, { ...m.input, reply: [], busy: true });
      await render();
      const reply = replyLines(await sendRequest({ fetch }, port, m.input));
      requests.set(cur.labKey, { ...m.input, reply });
      await render();
    } else if (m.type === "answer") {
      const cur = current;
      note.clear();
      await helpFor(cur, await deps.attempts.who(cur.labKey)).click();
      await render();
    } else if (m.type === "next") {
      const cur = current;
      const at = placeOf(cur);
      viewing = undefined;
      await nextAtClick(
        {
          // Only while the lab on screen is still the one that was clicked.
          state: () =>
            current?.labKey === cur.labKey
              ? runStates.get(cur.labKey)
              : undefined,
          outline: () => outlineOf(at),
          account: () => deps.attempts.who(cur.labKey),
          ranUnder: () => ranUnder.get(cur.labKey),
          executeCommand: (c, a) => vscode.commands.executeCommand(c, a),
        },
        at,
      );
    } else if (m.type === "run") {
      viewing = undefined;
      note.clear();
      await vscode.commands.executeCommand(
        id("runCheck"),
        vscode.Uri.file(join(current.folder, current.state.entry)),
      );
    } else if (m.type === "task") {
      const suite = await deps.suites.read(current.labKey);
      const hash = sha256(current.labKey);
      tasks.set(hash, suite?.statement ?? "");
      await vscode.commands.executeCommand(
        "markdown.showPreview",
        vscode.Uri.from({ scheme: TASK_SCHEME, path: `/${hash}/Task.md` }),
      );
    } else if (m.type === "view") {
      const who = await deps.attempts.who(current.labKey);
      const attemptId =
        (await deps.attempts.list(current.labKey, who)).find((a) => a.n === m.n)
          ?.attemptId ?? null;
      viewing = { n: m.n, who, attemptId };
      await render();
      await deps.docs.compare(lab, m.n, who);
    } else if (m.type === "restore") {
      // Only what was chosen, for the account it was chosen under; a stale click writes nothing.
      const chosen = viewing?.n === m.n ? viewing : undefined;
      if (chosen)
        await deps.docs.restore(lab, m.n, {
          who: chosen.who,
          attemptId: chosen.attemptId,
        });
      viewing = undefined;
      await render();
    } else if (m.type === "back") {
      viewing = undefined;
      await render();
      await vscode.window.showTextDocument(
        vscode.Uri.file(join(lab.folder, lab.entry)),
      );
    }
  }

  async function retarget(file: string): Promise<void> {
    const found = await deps.labForFile(file);
    if (!found) return;
    const labKey = `${found.state.site}|${found.state.assignmentId}`;
    if (current?.labKey !== labKey) {
      viewing = undefined;
      note.clear();
      deps.server.stopOn("retarget");
    }
    current = { ...found, labKey };
    await render();
  }

  async function resolve(v: vscode.WebviewView): Promise<void> {
    view = v;
    v.webview.options = { enableScripts: true, localResourceRoots: [] };
    v.webview.onDidReceiveMessage((m: unknown) => void handle(m));
    v.onDidDispose(() => (view = undefined));
    const file = vscode.window.activeTextEditor?.document.uri;
    if (file?.scheme === "file") await retarget(file.fsPath);
    await render();
  }

  async function resolveQuiz(v: vscode.WebviewView): Promise<void> {
    quizView = v;
    v.webview.options = { enableScripts: true, localResourceRoots: [] };
    v.webview.onDidReceiveMessage((m: unknown) => handleQuiz(m));
    v.onDidDispose(() => {
      if (quizView === v) quizView = undefined;
    });
    await render();
  }

  return {
    retarget,
    /** The account changed: a refusal shown for the old one must not come back. */
    accountChanged: () => {
      note.clear();
      ranUnder.clear();
      void render();
    },
    /** The quiz page, until `endQuiz`; `send` gets what the learner pressed. */
    showQuiz(model: QuizStripModel, send: (m: QuizStripMessage) => void): void {
      quiz = { model, send };
      void render();
    },
    /** Back to the lab strip. */
    endQuiz(): void {
      if (!quiz) return;
      quiz = undefined;
      void render();
    },
    /** The lab's checks arrived: show them if that lab is the one on screen. */
    refresh(labKey: string): void {
      if (current?.labKey === labKey) void render();
    },
    /** Register everything with VS Code. */
    register(): vscode.Disposable {
      const changed = deps.onCheckState(({ labKey, state }) => {
        runStates.set(labKey, state);
        if (state.phase === "running") viewing = undefined;
        // Run & check stops the learner's server first (only the start of a run, not its progress).
        if (state.phase === "running" && deps.server.state().running)
          deps.server.stopOn("check");
        if (current?.labKey === labKey) void render();
        // Only the run start says whose run it is: a late event after a sign-in switch must not stamp the new account.
        if (state.phase === "running")
          void deps.attempts.who(labKey).then((w) => {
            ranUnder.set(labKey, w);
            if (current?.labKey === labKey) void render();
          });
      });
      return vscode.Disposable.from(
        changed,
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
