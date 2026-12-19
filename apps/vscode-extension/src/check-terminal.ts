import { join } from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

import type * as vscode from "vscode";

export interface CheckTerminal {
  show(): void;
  runProgram(args: RunArgs): Promise<void>;
  write(lines: string[]): void;
  clear(): void;
  /** Ctrl+C in the terminal: the run in progress should stop. */
  onInterrupt?(listener: () => void): void;
  dispose(): void;
  /** Called when the learner closes the terminal tab. */
  onClose?(listener: () => void): void;
  /** For Task 6 to register with vscode.window.registerTerminalLinkProvider. */
  linkProvider(
    folder: string,
    files: () => string[],
  ): vscode.TerminalLinkProvider<FileLink>;
}

type FileLink = vscode.TerminalLink & { path: string; line: number };

interface RunArgs {
  node: string;
  folder: string;
  entry: string;
  port: number;
  waitMs: number;
  signal: AbortSignal;
}

const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");

function killTree(child: ChildProcess) {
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
  const emit = (s: string) => listeners.forEach((l) => l(s));
  const killProgram = () => child && killTree(child);
  return {
    onData: (l: (s: string) => void) => void listeners.push(l),
    onInterrupt: (l: () => void) => void interrupts.push(l),
    write: (lines: string[]) => emit(lines.map((l) => `${l}\r\n`).join("")),
    clear: () => emit("\u001b[2J\u001b[3J\u001b[H"),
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
    runProgram(a: RunArgs): Promise<void> {
      emit(`› node ${a.entry}   (started by ProCodrr, port ${a.port})\r\n`);
      return new Promise((resolve) => {
        const c = spawn(a.node, [a.entry], {
          cwd: a.folder,
          env: { ...process.env, PORT: String(a.port), HOST: "127.0.0.1" },
          stdio: "pipe",
          detached: process.platform !== "win32",
        });
        child = c;
        const onOut = (b: Buffer) => emit(crlf(b.toString()));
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
          resolve();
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

export function createCheckTerminal(
  name: string,
  location?: vscode.TerminalOptions["location"],
): CheckTerminal {
  // Loaded here so the pure parts above run under plain node in tests.
  const vs = require("vscode") as typeof vscode;
  const core = createPtyCore();
  const emitter = new vs.EventEmitter<string>();
  core.onData((s) => emitter.fire(s));
  const terminal = vs.window.createTerminal({
    name,
    ...(location ? { location } : {}),
    pty: {
      onDidWrite: emitter.event,
      open() {},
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
    linkProvider: (folder, files) => ({
      provideTerminalLinks: (c) =>
        findLinks(c.line, files()).map((l) => ({
          ...l,
          tooltip: "Open in editor",
        })),
      async handleTerminalLink(link) {
        const doc = await vs.workspace.openTextDocument(
          vs.Uri.file(join(folder, link.path)),
        );
        const at = new vs.Position(Math.max(0, link.line - 1), 0);
        await vs.window.showTextDocument(doc, {
          selection: new vs.Range(at, at),
        });
      },
    }),
  };
}
