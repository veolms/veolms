import * as vscode from "vscode";

import type { Api } from "./api.ts";
import type { CheckTerminal } from "./check-terminal.ts";
import { FLAVOUR, id } from "./flavour.ts";
import type { LastOpened } from "./last-opened.ts";
import { logoSvg } from "./logo.ts";
import { addNext, labAfterQuiz } from "./next-item.ts";
import { lessonPagePath } from "./panel.ts";
import { createQuizController } from "./quiz-client.ts";
import { quizLookup } from "./quiz-lookup.ts";
import { questionDoc, type QuestionCode } from "./quiz-model.ts";
import { runQuizCode } from "./quiz-run.ts";
import {
  parseQuizStripMessage,
  type QuizStripMessage,
  type QuizStripModel,
} from "./quiz-strip-html.ts";
import type { Tips } from "./tips.ts";
import {
  lockMessage,
  type LabArgs,
  type OpenArgs,
  type TreeModel,
} from "./tree-model.ts";

/** Serves a question's code (or its prompt) as a read-only document. */
export const QUIZ_SCHEME = `${FLAVOUR.name}-quiz`;

export interface QuizViewDeps {
  api: Api;
  /** The account the site is signed in as now, if any. */
  who(site: string): Promise<string | undefined>;
  model: Pick<TreeModel, "outline">;
  strip: {
    showQuiz(
      model: QuizStripModel,
      send: (m: QuizStripMessage) => void,
      /** Settles once the question is open in its editor. */
      shown?: Promise<unknown>,
    ): void;
    endQuiz(): void;
  };
  focus: { enter(lab: { folder: string; files: string[] }): Promise<void> };
  tips: Pick<Tips, "for" | "done">;
  /** The quiz's own terminal, in the editor area: closed when the quiz ends. */
  terminal: Pick<
    CheckTerminal,
    "show" | "clear" | "write" | "runProgram" | "dispose"
  >;
  /** The extension's global storage: "Run this code" files go under it. */
  storageRoot: string;
  nodeVersion(command: string, args: string[]): Promise<string>;
  showInfo(message: string): void;
  showError(message: string): void;
  log(line: string): void;
  /** A quiz was opened: remembered so Continue can offer it. */
  opened?(site: string, account: string, item: Omit<LastOpened, "at">): void;
}

/** A lesson quiz in focus mode: the code in a read-only editor, the choices in the strip. */
export function createQuizView(deps: QuizViewDeps) {
  const docs = new Map<string, string>(); // document path -> text
  const changed = new vscode.EventEmitter<vscode.Uri>();
  let active:
    | {
        site: string;
        account: string | undefined;
        courseId: string;
        lessonId: string;
        assignmentId: string;
      }
    | undefined;
  /** What the result's "Next" opens. */
  let nextArgs: LabArgs | undefined;
  const look = {
    mac: process.platform === "darwin",
    logo: logoSvg(FLAVOUR.name),
  };
  /** What the strip shows now; keys 1 to 4 are checked against it. */
  let last: QuizStripModel | undefined;
  /** The question document on screen. */
  let shown: string | undefined;
  let running: AbortController | undefined;
  /** The output shows a result. */
  let scored = false;

  const setContext = (on: boolean) =>
    vscode.commands.executeCommand("setContext", id("inQuiz"), on);

  /** Closes the quiz tabs but the one on screen. */
  const closeOldTabs = () =>
    vscode.window.tabGroups.close(
      vscode.window.tabGroups.all
        .flatMap((g) => g.tabs)
        .filter(
          (t) =>
            t.input instanceof vscode.TabInputText &&
            t.input.uri.scheme === QUIZ_SCHEME &&
            t.input.uri.path !== shown,
        ),
    );

  async function showQuestion(model: QuizStripModel): Promise<void> {
    if (model.kind !== "question" || !active) return;
    const q = model.session.questions[model.session.index];
    if (!q) return;
    const doc = questionDoc(active.assignmentId, q, model.session.index);
    const uri = vscode.Uri.from({ scheme: QUIZ_SCHEME, path: doc.path });
    if (doc.text === undefined) {
      if (doc.path === shown) return;
      shown = doc.path;
      // With no file in column one, the last question's output would move there and later cover the code.
      deps.terminal.dispose();
      // The panel says it all: a file with the question again would only take over an open notes page.
      await closeOldTabs();
      // Keys 1 to 4 now go to the panel.
      await vscode.commands.executeCommand(`${id("quizStrip")}.focus`);
      return;
    }
    docs.set(doc.path, doc.text);
    // The same name holds other code in another try or account, and VS Code may still hold the old text.
    changed.fire(uri);
    if (doc.path === shown) return;
    // The score may be in column one: "Try again" starts without it.
    if (scored) deps.terminal.dispose();
    scored = false;
    shown = doc.path;
    // Column one: the run output may have the focus in the column beside.
    await vscode.window.showTextDocument(uri, {
      preview: false,
      viewColumn: vscode.ViewColumn.One,
    });
    await closeOldTabs();
  }

  /** Never throws: the quiz controller would take a failure for a quiz that cannot open. */
  async function runCode(code: QuestionCode, file: string): Promise<void> {
    if (!active) return;
    try {
      running?.abort();
      const mine = (running = new AbortController());
      await runQuizCode(
        {
          terminal: deps.terminal,
          storageRoot: deps.storageRoot,
          nodeVersion: deps.nodeVersion,
          nodeProblem: async (node) => {
            const choice = await vscode.window.showErrorMessage(
              node.message,
              ...(node.link ? ["Download Node.js"] : []),
            );
            if (choice && node.link)
              await vscode.env.openExternal(vscode.Uri.parse(node.link));
          },
        },
        active.assignmentId,
        code,
        file,
        mine.signal,
      );
    } catch (error) {
      deps.log(`quiz: could not run the code — ${String(error)}`);
      deps.showError("This code could not be run.");
    }
  }

  async function allLessons(): Promise<void> {
    await vscode.commands.executeCommand(id("leaveFocus"));
    await vscode.commands.executeCommand(id("showView"));
  }

  /** The page with the tip it has now: only a question has one. */
  function withTip(model: QuizStripModel): QuizStripModel {
    if (model.kind !== "question") return model;
    const q = model.session.questions[model.session.index];
    const choices = !!q && q.questionType !== "short_answer";
    return { ...model, tip: deps.tips.for({ in: "quiz", choices }) };
  }

  const tipOf = (model: QuizStripModel) =>
    model.kind === "question" ? model.tip?.id : undefined;

  /** Draws the page again, for a tip that has gone or come back. */
  function redraw(): void {
    if (!last) return;
    const next = withTip(last);
    // A new page wipes an answer being typed: only a changed tip is worth that.
    if (tipOf(next) === tipOf(last)) return;
    last = next;
    deps.strip.showQuiz(last, send);
  }

  /** A number key was used, or the tip closed. */
  function keysKnown(): void {
    void deps.tips.done("keys");
    if (last?.kind === "question" && last.tip) redraw();
  }

  /** A press in the panel: leaving and moving on are the view's own, the rest is the quiz's. */
  function send(m: QuizStripMessage): void {
    if (m.type === "tipClose") return keysKnown();
    if (m.type === "pick" && m.key) keysKnown();
    if (m.type === "lessons") void allLessons();
    else if (m.type === "nextLab")
      void vscode.commands.executeCommand(id("openLab"), nextArgs);
    else void controller.handle(m);
  }

  /** The result is on screen at once; "Next" joins it when the outline is read. */
  function offerNext(result: QuizStripModel): void {
    const quiz = active;
    if (result.kind !== "result" || !quiz) return;
    void addNext(
      () => active === quiz && last === result,
      () => deps.model.outline(quiz.site, quiz.courseId),
      (outline) => {
        const next = labAfterQuiz(outline, quiz.lessonId);
        if (!next) return;
        nextArgs = {
          site: quiz.site,
          courseId: quiz.courseId,
          lessonId: next.lessonId,
          assignmentId: next.assignmentId,
        };
        last = { ...result, next: { title: next.title } };
        deps.strip.showQuiz(last, send);
      },
    );
  }

  const controller = createQuizController({
    api: deps.api,
    who: deps.who,
    ...look,
    render: (model) => {
      last = withTip(model);
      const shown = showQuestion(model).catch((error) =>
        deps.log(`quiz: could not show the question — ${String(error)}`),
      );
      deps.strip.showQuiz(last, send, shown);
      offerNext(model);
    },
    terminal: {
      write: (lines) => {
        scored = true;
        deps.terminal.show();
        deps.terminal.write(lines);
      },
    },
    runCode,
    openWebsite: (url) => void vscode.env.openExternal(vscode.Uri.parse(url)),
  });

  /** The session is over: strip back to the lab, keys off, quiz tabs closed. True when one was open. */
  function end(): boolean {
    if (!active) return false;
    active = last = shown = undefined;
    controller.close();
    running?.abort();
    deps.terminal.dispose();
    deps.strip.endQuiz();
    void setContext(false);
    void closeOldTabs();
    return true;
  }

  async function openQuiz(args: OpenArgs): Promise<void> {
    if (args.kind !== "quiz") return deps.showInfo("This lesson has no quiz.");
    let pageUrl: string | undefined;
    let lessonTitle: string | undefined;
    let lockedWords: string | undefined;
    // A link names the lesson only; a tree row also carries the quiz.
    const found = await quizLookup(async () => {
      const outline = await deps.model.outline(args.site, args.courseId);
      const lesson = outline.sections
        .flatMap((s) => s.lessons)
        .find((l) => l.id === args.lessonId);
      if (!lesson) return;
      if (lesson.locked) lockedWords = lockMessage(lesson.lockReason);
      lessonTitle = lesson.title;
      pageUrl = new URL(
        lessonPagePath(outline.course.slug, lesson.slug, "quiz"),
        args.site,
      ).href;
      return lesson;
    }, args.quizAssignmentId);
    if (lockedWords) return deps.showInfo(lockedWords);
    if ("say" in found) return deps.showInfo(found.say);
    const assignmentId = found.id;
    docs.clear();
    shown = undefined;
    deps.terminal.dispose();
    // Another quiz's question must not stay in the editor behind this one's message or result.
    await closeOldTabs();
    const title = lessonTitle ? `${lessonTitle} quiz` : "Quiz";
    const quiz = (active = {
      site: args.site,
      account: await deps.who(args.site),
      courseId: args.courseId,
      lessonId: args.lessonId,
      assignmentId,
    });
    // The strip is not on screen yet: it opens with this line, not with a lab's.
    last = { kind: "message", text: "Opening the quiz…", title, ...look };
    deps.strip.showQuiz(last, send);
    await setContext(true);
    // "All lessons" on the opening page, here or after any wait below: nothing more to open.
    if (active !== quiz) return;
    try {
      await deps.focus.enter({ folder: "", files: [] });
    } catch (error) {
      deps.log(`quiz: could not enter focus — ${String(error)}`);
      end();
      return deps.showError("The quiz could not be opened.");
    }
    if (active !== quiz) return;
    try {
      // Its own panel tab: shown even when focus mode was already on with another tab up.
      await vscode.commands.executeCommand(`${id("quizStrip")}.focus`);
      await vscode.commands.executeCommand(
        "workbench.action.focusActiveEditorGroup",
      );
    } catch (error) {
      deps.log(`quiz: could not show the quiz tab — ${String(error)}`);
    }
    // Opening the controller after the end would start a try and draw the quiz back.
    if (active !== quiz) return;
    const reached = await controller.open({
      site: args.site,
      courseId: args.courseId,
      lessonId: args.lessonId,
      assignmentId,
      title,
      ...(pageUrl ? { pageUrl } : {}),
    });
    if (reached && lessonTitle && active?.account)
      deps.opened?.(args.site, active.account, {
        kind: "quiz",
        courseId: args.courseId,
        lessonId: args.lessonId,
        assignmentId,
        title: `${lessonTitle} quiz`,
      });
  }

  return {
    openQuiz,
    redraw,
    /** Keys 1 to 4 in the code editor: the same as pressing the button. */
    pickKey(index: unknown): void {
      if (!last || typeof index !== "number") return;
      const m = parseQuizStripMessage({ type: "pick", n: index + 1 }, last);
      if (!m) return;
      keysKnown();
      void controller.handle(m);
    },
    /** Ctrl+Enter in the code editor: the same as "Run this code" (nothing when the question has no code to run). */
    runKey(): void {
      if (!last) return;
      const m = parseQuizStripMessage({ type: "run" }, last);
      if (m) void controller.handle(m);
    },
    end,
    /** Signed out, or in as someone else: the quiz of the old account goes. */
    async accountChanged(site: string): Promise<void> {
      const mine = active;
      if (mine?.site !== site) return;
      const now = await deps.who(site);
      if (active === mine && now !== mine.account) end();
    },
    register(): vscode.Disposable {
      return vscode.Disposable.from(
        changed,
        vscode.workspace.registerTextDocumentContentProvider(QUIZ_SCHEME, {
          onDidChange: changed.event,
          provideTextDocumentContent: (uri) => docs.get(uri.path) ?? "",
        }),
      );
    },
  };
}

export type QuizView = ReturnType<typeof createQuizView>;
