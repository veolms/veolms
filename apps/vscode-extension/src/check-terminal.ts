import { isAbsolute, join, relative } from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

import type * as vscode from "vscode";

import { runAsNode } from "@veolms/code-checker";
import { plainCrash } from "./pretty.ts";

export interface CheckTerminal {
  show(): void;
  /** Settles when the program has ended, with the last of what it printed (see plainCrash). */
  runProgram(args: RunArgs): Promise<string>;
  write(lines: string[]): void;
  clear(): void;
  /** Output for this lab's folder starts: a screen last used by another lab is cleared first. */
  begin?(folder: string): void;
  /** Ctrl+C in the terminal: the run in progress should stop. */
  onInterrupt?(listener: () => void): void;
  dispose(): void;
  /** Called when the learner closes the terminal tab. */
  onClose?(listener: () => void): void;
  /** What opens a clicked link; the lazy terminal (lazy-terminal.ts) finds the links and is what gets registered. */
  linkProvider(
    current: () => TerminalLab | undefined,
  ): Pick<vscode.TerminalLinkProvider<FileLink>, "handleTerminalLink">;
  /** Whether this terminal is ours (a link provider sees every terminal). */
  owns?(t: vscode.Terminal): boolean;
}

/** The lab whose checklist is on show: its folder and the files listed for it (relative). */
export type TerminalLab = { folder: string; files: string[] };

export type FileLink = vscode.TerminalLink & { path: string; line: number };

interface RunArgs {
  node: string;
  folder: string;
  entry: string;
  port: number;
  waitMs: number;
  signal: AbortSignal;
}

/** The most kept of what a program printed. */
const PRINTED_MAX = 4000;
const COLOURS = /\u001b\[[0-9;]*m/g;

const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");

export function killTree(child: ChildProcess) {
  if (child.pid === undefined) return;
  if (process.platform === "win32")
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}

/** The terminal's logic with no vscode in it: text out via onData, typing in via handleInput. */
export function createPtyCore() {
  const listeners: Array<(s: string) => void> = [];
  const interrupts: Array<() => void> = [];
  let child: ChildProcess | undefined;
  let line = ""; // typed since the last Enter, sent to the program on Enter
  // VS Code drops what a pty says before it is opened, and a run no longer shows the terminal.
  let held: string[] | undefined = [];
  const emit = (s: string) =>
    held ? void held.push(s) : listeners.forEach((l) => l(s));
  const killProgram = () => child && killTree(child);
  return {
    onData: (l: (s: string) => void) => void listeners.push(l),
    opened() {
      const early = held ?? [];
      held = undefined;
      early.forEach(emit);
    },
    onInterrupt: (l: () => void) => void interrupts.push(l),
    write: (lines: string[]) => emit(lines.map((l) => `${l}\r\n`).join("")),
    clear() {
      // Not opened yet: what is held would be wiped on arrival, so only the newest run is kept.
      if (held) held = [];
      emit("\u001b[2J\u001b[3J\u001b[H");
    },
    handleInput(data: string) {
      // The pty is raw: we echo, edit the line and send it to the program on Enter.
      for (const ch of data) {
        if (ch === "\x03") {
          if (child) emit("^C\r\n");
          line = "";
          killProgram();
          interrupts.forEach((l) => l());
        } else if (!child)
          continue; // nothing is listening: echo nothing
        else if (ch === "\r" || ch === "\n") {
          emit("\r\n");
          child.stdin?.write(line + "\n");
          line = "";
        } else if (ch === "\x7f") {
          if (line) {
            line = line.slice(0, -1);
            emit("\b \b");
          }
        } else {
          line += ch;
          emit(ch);
        }
      }
    },
    runProgram(a: RunArgs): Promise<string> {
      let printed = "";
      emit(`› node ${a.entry}   (started by ProCodrr, port ${a.port})\r\n`);
      return new Promise((resolve) => {
        const c = spawn(a.node, [a.entry], {
          cwd: a.folder,
          env: {
            ...process.env,
            ...runAsNode(a.node),
            PORT: String(a.port),
            HOST: "127.0.0.1",
          },
          stdio: "pipe",
          detached: process.platform !== "win32",
        });
        child = c;
        const onOut = (b: Buffer) => {
          printed = (printed + b.toString()).slice(-PRINTED_MAX);
          emit(crlf(b.toString()));
        };
        c.stdout?.on("data", onOut);
        c.stderr?.on("data", onOut);
        c.stdin?.on("error", () => {});
        const stop = () => killTree(c);
        const timer = setTimeout(stop, a.waitMs);
        a.signal.addEventListener("abort", stop, { once: true });
        if (a.signal.aborted) stop();
        const done = () => {
          clearTimeout(timer);
          a.signal.removeEventListener("abort", stop);
          if (child === c) {
            child = undefined;
            line = "";
          }
          resolve(plainCrash(printed.replace(COLOURS, "").trim()));
        };
        c.on("close", done);
        c.on("error", done);
      });
    },
    killProgram,
  };
}

/** `path:line` for the listed files only. */
export function findLinks(text: string, files: string[]) {
  const out: {
    startIndex: number;
    length: number;
    path: string;
    line: number;
  }[] = [];
  for (const m of text.matchAll(/([^\s:"'()]+):(\d+)/g)) {
    const p = m[1];
    if (p !== undefined && files.includes(p))
      out.push({
        startIndex: m.index,
        length: m[0].length,
        path: p,
        line: Number(m[2]),
      });
  }
  return out;
}

/** Links for `name:line` in a terminal line: our terminal, a listed file, inside the lab's folder. */
export function terminalLinks(
  line: string,
  ours: boolean,
  current: TerminalLab | undefined,
) {
  if (!ours || !current) return [];
  const inside = (name: string) => {
    if (isAbsolute(name)) return false;
    const r = relative(current.folder, join(current.folder, name));
    return r !== "" && !r.startsWith("..") && !isAbsolute(r);
  };
  return findLinks(line, current.files.filter(inside)).map((l) => ({
    ...l,
    path: join(current.folder, l.path),
  }));
}

export function createCheckTerminal(
  name: string,
  location?: vscode.TerminalOptions["location"],
  iconPath?: vscode.Uri,
): CheckTerminal {
  // Loaded here so the pure parts above run under plain node in tests.
  const vs = require("vscode") as typeof vscode;
  const core = createPtyCore();
  const emitter = new vs.EventEmitter<string>();
  core.onData((s) => emitter.fire(s));
  const terminal = vs.window.createTerminal({
    name,
    ...(location ? { location } : {}),
    ...(iconPath ? { iconPath } : {}),
    pty: {
      onDidWrite: emitter.event,
      open: () => core.opened(),
      close: () => core.killProgram(),
      handleInput: core.handleInput,
    },
  });
  return {
    show: () => terminal.show(true),
    runProgram: core.runProgram,
    write: core.write,
    clear: core.clear,
    onInterrupt: core.onInterrupt,
    onClose: (listener) => {
      const sub = vs.window.onDidCloseTerminal((t) => {
        if (t !== terminal) return;
        sub.dispose();
        core.killProgram();
        emitter.dispose();
        listener();
      });
    },
    dispose: () => {
      core.killProgram();
      terminal.dispose();
      emitter.dispose();
    },
    owns: (t) => t === terminal,
    linkProvider: () => ({
      async handleTerminalLink(link) {
        const doc = await vs.workspace.openTextDocument(vs.Uri.file(link.path));
        const at = new vs.Position(Math.max(0, link.line - 1), 0);
        await vs.window.showTextDocument(doc, {
          selection: new vs.Range(at, at),
        });
      },
    }),
  };
}
