/**
 * Runs what the learner typed in "Try it": their own function with their own
 * values, or their program with their own words. It is no check: nothing is
 * kept, sent or counted.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";

import { runAsNode } from "@veolms/code-checker";

import { killTree } from "./check-terminal.ts";
import type { TryKind } from "./try-example.ts";
import { plainCrash, pretty } from "./pretty.ts";
import type { Asked } from "./try-child.ts";

export interface TryResult {
  ok: boolean;
  /** What happened, as a heading. */
  words: string;
  /** What a request handler answered with. */
  status?: number;
  /** The value, or the error, laid out. */
  value?: string;
  /** What the code printed on the way. */
  printed?: string;
  note?: string;
}

interface Place {
  /** What node is started with for typed code: the built `try-child`. */
  child: string[];
  /** What starts the entry. */
  node: string;
  folder: string;
  entry: string;
  timeoutMs?: number;
}

const KEPT = 20_000;
/** The longest value: the page shows its start and says so. */
const VALUE = 1_000_000;
/** How long code may go on after it has answered. */
const AFTER_MS = 1500;
const COLOURS = /\u001b\[[0-9;]*m/g;

export type Said = {
  value?: string;
  json?: boolean;
  status?: number;
  error?: string;
  typed?: boolean;
};

/** Starts it, and settles when it has answered, ended or run out of time. */
function start(
  at: Place,
  args: string[],
  env: Record<string, string>,
  ask?: object,
): Promise<{
  printed: string;
  said?: Said;
  code?: number | null;
  late?: true;
  broken?: true;
}> {
  return new Promise((resolve) => {
    const child: ChildProcess = spawn(at.node, args, {
      cwd: at.folder,
      env: { ...process.env, ...runAsNode(at.node), ...env },
      stdio: ["ignore", "pipe", "pipe", ...(ask ? (["ipc"] as const) : [])],
      detached: process.platform !== "win32",
    });
    let printed = "";
    let cut = false;
    const onOut = (s: string) => {
      printed += s;
      cut ||= printed.length > KEPT;
      printed = printed.slice(-KEPT);
    };
    // As text: a letter may come in two pieces.
    child.stdout?.setEncoding("utf8").on("data", onOut);
    child.stderr?.setEncoding("utf8").on("data", onOut);
    let settled = false;
    let closed = false;
    let said: Said | undefined;
    const done = (how: {
      code?: number | null;
      late?: true;
      broken?: true;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Not closed: it goes on, or a program it started does.
      if (!closed) {
        killTree(child);
        // One that cut itself loose must not keep us listening.
        child.stdout?.destroy();
        child.stderr?.destroy();
      }
      const text = printed.replace(COLOURS, "").trimEnd();
      resolve({
        printed: cut
          ? `(Only the end is shown: it printed more than ${KEPT} characters.)\n${plainCrash(text)}`
          : plainCrash(text),
        said,
        ...how,
      });
    };
    let timer = setTimeout(() => done({ late: true }), at.timeoutMs ?? 5000);
    child.once("message", (m) => {
      said = m as Said;
      // It ends by itself now; what it still prints on a timer is waited for, but not for ever.
      clearTimeout(timer);
      timer = setTimeout(() => done({}), AFTER_MS);
    });
    child.once("exit", (code) => {
      // A program it started may hold the output open.
      clearTimeout(timer);
      timer = setTimeout(() => done({ code }), 500);
    });
    child.once("close", (code) => {
      closed = true;
      done({ code });
    });
    child.once("error", () => done({ broken: true }));
    if (ask) child.send(ask, () => {});
  });
}

const BROKEN: TryResult = {
  ok: false,
  words: "Your code could not be started",
  note: "Press Run to see why.",
};
const LATE = "Your code did not finish in 5 seconds";

/** `text` is code; `name` finds the function of a script that exports nothing. */
export async function tryCode(
  at: Place,
  text: string,
  name?: string,
): Promise<TryResult> {
  const { printed, said, late, broken } = await start(at, at.child, {}, {
    entry: join(at.folder, at.entry),
    folder: at.folder,
    name,
    text,
    kept: VALUE,
  } satisfies Asked);
  const also = printed ? { printed } : {};
  if (broken) return BROKEN;
  if (late)
    return {
      ok: false,
      words: LATE,
      note: "Look for a loop that never ends, or a promise that never settles.",
      ...also,
    };
  if (!said)
    return {
      ok: false,
      words: "Your code ended before it returned anything",
      note: "Look for process.exit() in it.",
      ...also,
    };
  if (said.error !== undefined)
    return {
      ok: false,
      words: said.typed
        ? "There is a mistake in what you typed"
        : "Your code stopped with an error",
      value: said.error,
      ...(!said.typed && also),
    };
  return {
    ok: true,
    words: "Your code returned",
    value: said.json ? pretty(said.value!) : said.value!,
    ...(said.status !== undefined && { status: said.status }),
    ...also,
  };
}

/** `node index.js "Call Kabir"`, with settings such as `PORT=4000` in front if any. */
export async function tryCommand(
  at: Place,
  command: string,
): Promise<TryResult> {
  const words = [...command.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)].map(
    ([w]) => w.replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b),
  );
  const first = words.findIndex((w) => !/^[A-Za-z_]\w*=/.test(w));
  const file = words[first + 1]?.replace(/^\.[\\/]/, "");
  // How PowerShell and cmd give a setting: here it goes in front, on every computer.
  if (/^\s*(\$env:|set\s|export\s)/i.test(command))
    return {
      ok: false,
      words: "Put settings in front of the command",
      note: `Like this: PORT=4000 node ${at.entry}. It works here on every computer.`,
    };
  if (words[first] !== "node" || file !== at.entry)
    return {
      ok: false,
      words: `Start with: node ${at.entry}`,
      note: "Write your own words after it, as you do in a terminal.",
    };
  const env = Object.fromEntries(
    words.slice(0, first).map((w) => {
      const cut = w.indexOf("=");
      return [w.slice(0, cut), w.slice(cut + 1)];
    }),
  );
  const { printed, code, late, broken } = await start(
    at,
    [join(at.folder, at.entry), ...words.slice(first + 2)],
    env,
  );
  if (broken) return BROKEN;
  const value = printed || "(nothing)";
  if (late)
    return {
      ok: false,
      words: LATE,
      note: "It was stopped. This is what it printed until then.",
      value,
    };
  return {
    ok: true,
    words: "Your program printed",
    value,
    ...(code && { note: `It ended with exit code ${code}.` }),
  };
}

/** The call a request becomes, for a lab whose function answers requests. */
const requestCall = (
  fn: string,
  key: string,
  input: { method: string; path: string; body?: string },
): string => {
  let body: unknown = input.body;
  try {
    body = JSON.parse(input.body ?? "");
  } catch {
    // Not JSON: it goes as the text it is.
  }
  return `${fn}(${JSON.stringify({ method: input.method, [key]: input.path, ...(input.body && { body }) })})`;
};

/** What the learner asked for, run as their lab needs it. */
export function runTry(
  at: Place,
  kind: Exclude<TryKind, { kind: "server" }>,
  input: { method: string; path: string; body: string; text?: string },
): Promise<TryResult> {
  const text = input.text ?? "";
  if (kind.kind === "program") return tryCommand(at, text);
  if (kind.kind === "call") return tryCode(at, text, kind.name);
  const { method, path } = input;
  const body = kind.body && method === "POST" ? input.body : undefined;
  return tryCode(
    at,
    requestCall(kind.fn, kind.key, { method, path, body }),
    kind.fn,
  );
}
