/**
 * The editor's side of the left bar: one webview view, drawn from whatever it
 * was last handed (the paused page, then the labs list). The page is set once
 * and later drawings are sent into it; the page itself is in labs-bar-html.ts.
 */

import * as vscode from "vscode";

import { wayOut } from "./api.ts";
import { FLAVOUR, id } from "./flavour.ts";
import {
  barBody,
  barHtml,
  parseBarMessage,
  type BarMessage,
} from "./labs-bar-html.ts";
import type { BarCourse, BarModel } from "./labs-list.ts";

export interface BarSource {
  read(): Promise<BarModel | undefined>;
  /** The saved copy, shown while the first read is out. */
  saved?(): Promise<BarModel | undefined>;
  message(m: BarMessage): void;
}

export function createLabsBar(page: {
  extensionUri: vscode.Uri;
  nonce(): string;
}) {
  const media = vscode.Uri.joinPath(page.extensionUri, "media");
  let view: vscode.WebviewView | undefined;
  let source: BarSource | undefined;
  let description: string | undefined;
  // The last read; undefined when there is none, or something changed with no view to draw it on.
  let model: BarModel | undefined;
  // The model is the saved copy: the site has not answered yet, so nothing is claimed from it.
  let fromSaved = false;
  // What the page was last given.
  let drawn = "";
  // What webview.html holds: VS Code makes a hidden view's page again from it.
  let kept = { html: "", list: false };
  let reads = 0;
  // The lab that is on its way: every drawing marks it, whatever the model says.
  let onItsWay: { id: string } | undefined;
  // The newest read, while it may still be on its way.
  let pending: Promise<unknown> | undefined;
  const listeners = new Set<() => void>();
  const visibilityChanged = () => {
    for (const listener of listeners) listener();
  };
  const onScreen = (): BarModel => model ?? { kind: "loading" };
  const inside = () => barBody(onScreen(), FLAVOUR.displayName, onItsWay?.id);

  /** Sets the whole page, with the list already in it. */
  function write(v: vscode.WebviewView): void {
    kept = { html: inside(), list: onScreen().kind === "courses" };
    drawn = kept.html;
    v.webview.html = barHtml(
      onScreen(),
      {
        nonce: page.nonce(),
        csp: v.webview.cspSource,
        font: v.webview
          .asWebviewUri(vscode.Uri.joinPath(media, "manrope-core.woff2"))
          .toString(),
        name: FLAVOUR.displayName,
      },
      onItsWay?.id,
    );
  }

  const send = (v: vscode.WebviewView, html: string) =>
    void v.webview.postMessage({ type: "draw", html });

  function draw(): void {
    if (!view) return;
    const html = inside();
    // A hidden view gets the newest in its page. A list that must not stay (another account or site)
    // is taken out of the page's source at once, so that no page made again can show it.
    if (!view.visible || (kept.list && onScreen().kind !== "courses")) {
      if (html !== kept.html) write(view);
    } else if (html !== drawn) send(view, html);
    drawn = html;
  }

  function read(): Promise<BarModel | undefined> {
    const next = readNow();
    pending = next;
    return next;
  }

  async function readNow(): Promise<BarModel | undefined> {
    const mine = ++reads;
    if (!source) return undefined;
    let answered = false;
    // Nothing to show yet: the saved copy goes up while the site is asked.
    if (view && !model)
      void source.saved?.().then(
        (copy) => {
          if (!copy || answered || mine !== reads || model) return;
          model = copy;
          fromSaved = true;
          draw();
        },
        () => {},
      );
    let next: BarModel | undefined;
    try {
      next = await source.read();
    } catch (error) {
      next = { kind: "error", text: `Could not load. ${wayOut(error)}` };
    }
    answered = true;
    // A slower read never draws over a newer one.
    if (mine === reads) {
      model = next;
      fromSaved = false;
      draw();
    }
    return next;
  }

  /** Drops what is known, and any read on its way. */
  function forget(): void {
    reads++;
    model = undefined;
    fromSaved = false;
    pending = undefined;
  }

  /** Forgets the list and any read on its way, for when it must not stay on screen. */
  function clear(): void {
    forget();
    draw();
  }

  /** A course folds or unfolds at once: nothing is asked of the site for it. */
  function fold(courseId: string): void {
    if (model?.kind !== "courses") return;
    model = {
      ...model,
      courses: model.courses.map((c) =>
        c.id === courseId ? { ...c, open: !c.open } : c,
      ),
    };
    draw();
  }

  /** Something changed: reads again, or with no view only forgets. */
  function redraw(): void {
    if (view) void read();
    else forget();
  }

  return {
    /** VS Code draws a webview view once, so this is registered at activation, trusted or not. */
    register: (): vscode.Disposable =>
      vscode.window.registerWebviewViewProvider(id("courses"), {
        resolveWebviewView(v) {
          view = v;
          v.description = description;
          v.webview.options = {
            enableScripts: true,
            localResourceRoots: [media],
          };
          v.webview.onDidReceiveMessage((raw: unknown) => {
            // A page just made, maybe from an older source: what was sent before it loaded is lost.
            if ((raw as { type?: unknown } | null)?.type === "ready")
              return send(v, inside());
            const message = parseBarMessage(raw, onScreen());
            if (message?.type === "course") fold(message.id);
            if (message) source?.message(message);
          });
          v.onDidChangeVisibility(() => {
            draw();
            visibilityChanged();
          });
          v.onDidDispose(() => {
            if (view !== v) return;
            view = undefined;
            visibilityChanged();
          });
          write(v);
          void read();
          visibilityChanged();
        },
      }),
    /** Hands the view what to show and what a press does; disposing takes both back. */
    use(next: BarSource): vscode.Disposable {
      source = next;
      forget();
      // With no view nothing is read yet: it is read when the view appears, or when the courses are asked for.
      if (view) void read();
      return new vscode.Disposable(() => {
        if (source !== next) return;
        source = undefined;
        clear();
      });
    },
    /** The courses on the list; reads them when the list was never shown or has changed since. */
    async courses(): Promise<BarCourse[]> {
      await pending;
      const now =
        model?.kind === "courses" && !fromSaved ? model : await read();
      return now?.kind === "courses" ? now.courses : [];
    },
    /** Every course on the list could be read; a course that could not is not in `courses()`. */
    complete: (): boolean =>
      !fromSaved && model?.kind === "courses" && model.failed.length === 0,
    redraw,
    /** Marks a lab as on its way, until what it returns is called. A later one takes the mark over. */
    opening(id: string): () => void {
      const mine = (onItsWay = { id });
      draw();
      return () => {
        if (onItsWay !== mine) return;
        onItsWay = undefined;
        draw();
      };
    },
    /** The learner is at this lab now: marked with no new read. */
    moveTo(id: string): void {
      if (model?.kind !== "courses") return;
      // One still on its way was asked about the lab before; opening a lab reads the list again.
      reads++;
      model = {
        ...model,
        courses: model.courses.map((course) => ({
          ...course,
          lectures: course.lectures.map((lecture) => ({
            ...lecture,
            labs: lecture.labs.map((lab) => ({
              ...lab,
              here: lab.assignmentId === id,
            })),
          })),
        })),
      };
      draw();
    },
    /** The page marked a row by itself: it is drawn again whatever the model says. */
    repaint(): void {
      drawn = "";
      draw();
    },
    clear,
    describe(text: string | undefined): void {
      description = text;
      if (view) view.description = text;
    },
    visible: (): boolean => view?.visible ?? false,
    onVisibility(listener: () => void): vscode.Disposable {
      listeners.add(listener);
      return new vscode.Disposable(() => listeners.delete(listener));
    },
    async show(): Promise<void> {
      await vscode.commands.executeCommand(
        `workbench.view.extension.${FLAVOUR.name}`,
      );
    },
  };
}

export type LabsBar = ReturnType<typeof createLabsBar>;

/** What a press in the labs list does. */
export function barActions(deps: {
  site(): string | undefined;
  toggle(courseId: string): Promise<void>;
  /** Draws the list over what a press changed in the page. */
  redraw(): void;
  clear(): void;
}): (m: BarMessage) => void {
  const commands = {
    addSite: id("addSite"),
    signIn: id("signIn"),
    getStarted: id("getStarted"),
    retry: id("refresh"),
    trust: "workbench.trust.manage",
  };
  const run = async (m: BarMessage) => {
    // The view has folded it already; only the choice is kept.
    if (m.type === "course") return deps.toggle(m.id);
    const site = deps.site();
    if (m.type === "website") {
      if (site) await vscode.env.openExternal(vscode.Uri.parse(site));
      return;
    }
    if (m.type !== "lab") {
      // Shows it is trying, even when the answer comes out the same.
      if (m.type === "retry") deps.clear();
      return void (await vscode.commands.executeCommand(commands[m.type]));
    }
    const args = {
      site,
      courseId: m.courseId,
      lessonId: m.lab.lessonId,
      assignmentId: m.lab.assignmentId,
    };
    try {
      if (!site) return;
      await (m.lab.online
        ? vscode.commands.executeCommand(id("open"), {
            ...args,
            kind: "online-lab",
          })
        : vscode.commands.executeCommand(id("openLab"), args));
    } finally {
      // The page has marked the row: it is drawn right again, also after a failure or when nothing changed.
      deps.redraw();
    }
  };
  return (m) => void run(m).catch((error) => console.error(error));
}

/** A lab was opened: its course unfolds (the learner may fold it again) and the list is drawn again. */
export async function labOpened(
  courseId: string,
  opened: { set(courseId: string, open: boolean): Thenable<void> },
  redraw: () => void,
): Promise<void> {
  await opened.set(courseId, true);
  redraw();
}

/** Who is signed in, beside the list's title. Get started ticks its steps off the two contexts. */
export async function syncDescription(
  describe: () => Promise<string | undefined>,
  show: (text: string | undefined) => void,
): Promise<void> {
  const text = await describe();
  show(text);
  // There is a description only when signed in. Neither key is set before the first token read.
  const signedIn = text !== undefined;
  void vscode.commands.executeCommand("setContext", id("signedIn"), signedIn);
  void vscode.commands.executeCommand("setContext", id("signedOut"), !signedIn);
}
