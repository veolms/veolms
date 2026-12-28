/**
 * The editor's side of the left bar: one webview view, drawn from whatever it
 * was last handed (the paused page, then the labs list). The page itself is in
 * labs-bar-html.ts.
 */

import * as vscode from "vscode";

import { wayOut } from "./api.ts";
import { FLAVOUR, id } from "./flavour.ts";
import type { Size } from "./lab-width.ts";
import {
  barHtml,
  parseBarMessage,
  parseBarSize,
  type BarMessage,
} from "./labs-bar-html.ts";
import type { BarCourse, BarModel } from "./labs-list.ts";

export interface BarSource {
  read(): Promise<BarModel | undefined>;
  message(m: BarMessage): void;
  /** The page has a new size. */
  sized?(size: Size): void;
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
  // The model on screen, as text.
  let drawn = "";
  let reads = 0;
  // The newest read, while it may still be on its way.
  let pending: Promise<unknown> | undefined;
  const listeners = new Set<() => void>();
  const visibilityChanged = () => {
    for (const listener of listeners) listener();
  };
  const onScreen = (): BarModel => model ?? { kind: "loading" };

  function draw(): void {
    if (!view) return;
    const next = JSON.stringify(onScreen());
    // The same page again would only flicker.
    if (next === drawn) return;
    drawn = next;
    view.webview.html = barHtml(onScreen(), {
      nonce: page.nonce(),
      csp: view.webview.cspSource,
      font: view.webview
        .asWebviewUri(vscode.Uri.joinPath(media, "manrope-core.woff2"))
        .toString(),
      name: FLAVOUR.displayName,
    });
  }

  function read(): Promise<BarModel | undefined> {
    const next = readNow();
    pending = next;
    return next;
  }

  async function readNow(): Promise<BarModel | undefined> {
    const mine = ++reads;
    if (!source) return undefined;
    let next: BarModel | undefined;
    try {
      next = await source.read();
    } catch (error) {
      next = { kind: "error", text: `Could not load. ${wayOut(error)}` };
    }
    // A slower read never draws over a newer one.
    if (mine === reads) {
      model = next;
      draw();
    }
    return next;
  }

  /** Forgets the list and any read on its way, for when it must not stay on screen. */
  function clear(): void {
    reads++;
    model = undefined;
    draw();
  }

  return {
    /** VS Code draws a webview view once, so this is registered at activation, trusted or not. */
    register: (): vscode.Disposable =>
      vscode.window.registerWebviewViewProvider(id("courses"), {
        resolveWebviewView(v) {
          view = v;
          drawn = "";
          v.description = description;
          v.webview.options = {
            enableScripts: true,
            localResourceRoots: [media],
          };
          v.webview.onDidReceiveMessage((raw: unknown) => {
            const size = parseBarSize(raw);
            if (size) return source?.sized?.(size);
            const message = parseBarMessage(raw, onScreen());
            if (message) source?.message(message);
          });
          v.onDidChangeVisibility(visibilityChanged);
          v.onDidDispose(() => {
            if (view !== v) return;
            view = undefined;
            visibilityChanged();
          });
          draw();
          void read();
          visibilityChanged();
        },
      }),
    /** Hands the view what to show and what a press does; disposing takes both back. */
    use(next: BarSource): vscode.Disposable {
      source = next;
      model = undefined;
      void read();
      return new vscode.Disposable(() => {
        if (source !== next) return;
        source = undefined;
        clear();
      });
    },
    /** The courses on the list; reads them when the list was never shown or has changed since. */
    async courses(): Promise<BarCourse[]> {
      await pending;
      const now = model?.kind === "courses" ? model : await read();
      return now?.kind === "courses" ? now.courses : [];
    },
    /** Every course on the list could be read; a course that could not is not in `courses()`. */
    complete: (): boolean =>
      model?.kind === "courses" && model.failed.length === 0,
    /** Something changed: reads again, or with no view only forgets. */
    redraw(): void {
      if (view) return void read();
      reads++;
      model = undefined;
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
    if (m.type === "course") {
      await deps.toggle(m.id);
      return deps.redraw();
    }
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
    if (!site) return;
    const args = {
      site,
      courseId: m.courseId,
      lessonId: m.lab.lessonId,
      assignmentId: m.lab.assignmentId,
    };
    await (m.lab.online
      ? vscode.commands.executeCommand(id("open"), {
          ...args,
          kind: "online-lab",
        })
      : vscode.commands.executeCommand(id("openLab"), args));
  };
  return (m) => void run(m);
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
