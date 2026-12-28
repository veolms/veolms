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
  /** What starts the entry. */
  node: string;
  folder: string;
  entry: string;
  timeoutMs?: number;
}

const KEPT = 20_000;
const COLOURS = /\u001b\[[0-9;]*m/g;

/**
 * Loads the lab's entry and runs the typed code with everything it exports in
 * reach. The last thing typed is the value, as in a console. A plain script
 * with no exports gives its function by name.
 */
const CHILD = String.raw`
const { createRequire, stripTypeScriptTypes } = require("node:module");
const { pathToFileURL } = require("node:url");
const { inspect, isDeepStrictEqual } = require("node:util");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const post = process.send.bind(process);
// What was printed goes out first: the parent ends us at the message.
const send = (m) => process.stdout.write("", () => process.stderr.write("", () => post(m)));
// Not once: listening is what keeps this open until the answer is out.
process.on("message", async ({ entry, folder, name, text }) => {
  const url = pathToFileURL(folder).href;
  const said = (e) => {
    if (typeof e?.message !== "string") return "Thrown: " + inspect(e);
    const line = String(e.stack).split("\n").find((l) => (l.includes(folder) || l.includes(url)) && /:\d+/.test(l));
    const [, file, at] = /([^\\/]+?):(\d+)/.exec(line ? line.slice(line.indexOf(line.includes(url) ? url : folder) + (line.includes(url) ? url : folder).length) : "") ?? [];
    return (e.name ?? "Error") + ": " + e.message + (file ? "\n\n" + file + ", line " + at : "");
  };
  const fail = (e) => send({ error: said(e) });
  process.on("uncaughtException", fail);
  process.on("unhandledRejection", fail);
  try {
    const load = createRequire(entry);
    let all;
    const source = readFileSync(entry, "utf8");
    if (name && !/\bexports\b|^\s*export\b/m.test(source)) {
      const js = /\.[mc]?ts$/.test(entry) ? stripTypeScriptTypes(source) : source;
      all = { [name]: vm.compileFunction(js + "\n;return typeof " + name + "==='undefined'?undefined:" + name, ["require"], { filename: entry })(load) };
    } else {
      const got = await import(pathToFileURL(entry).href);
      const own = got.default;
      all = { ...got, ...(typeof own === "object" ? own : {}) };
      if (typeof own === "function") all[name || own.name] = own;
    }
    const keys = Object.keys(all).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k) && k !== "default" && k !== "require");
    const Async = (async () => {}).constructor;
    const make = (body) => new Async("require", ...keys, "return (async () => {" + body + "\n})()");
    const code = text.trim().replace(/[;\s]+$/, "");
    let run;
    const cuts = [0, ...[...code.matchAll(/[\n;]/g)].map((m) => m.index + 1)];
    try {
      make(code);
      // The shortest end that is a whole value is the value.
      for (const cut of cuts.reverse()) {
        try {
          run = make(code.slice(0, cut) + "\nreturn (" + code.slice(cut) + "\n)");
          break;
        } catch {}
      }
      run ??= make(code);
    } catch (e) {
      return send({ typed: true, error: e.name + ": " + e.message });
    }
    const value = await run(load, ...keys.map((k) => all[k]));
    let shown;
    try {
      const json = JSON.stringify(value);
      if (isDeepStrictEqual(JSON.parse(json), value)) shown = json;
    } catch {}
    const status = value?.status;
    send({
      json: shown !== undefined,
      value: (shown ?? inspect(value, { depth: 5, breakLength: 60 })).slice(0, ${KEPT}),
      status: Number.isInteger(status) && status > 99 && status < 600 ? status : undefined,
    });
  } catch (e) {
    fail(e);
  }
});`;

type Said = {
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
    const onOut = (b: Buffer) =>
      void (printed = (printed + b.toString()).slice(-KEPT));
    child.stdout?.on("data", onOut);
    child.stderr?.on("data", onOut);
    let settled = false;
    const done = (how: {
      said?: Said;
      code?: number | null;
      late?: true;
      broken?: true;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null) killTree(child);
      const text = printed.replace(COLOURS, "").trimEnd();
      resolve({ printed: plainCrash(text), ...how });
    };
    const timer = setTimeout(() => done({ late: true }), at.timeoutMs ?? 5000);
    // The printed lines and the message come by two ways: the lines get a moment.
    child.once("message", (said) =>
      setTimeout(() => done({ said: said as Said }), 20),
    );
    child.once("close", (code) => done({ code }));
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
  const { printed, said, late, broken } = await start(
    at,
    ["-e", CHILD],
    {},
    {
      entry: join(at.folder, at.entry),
      folder: at.folder,
      name,
      text,
    },
  );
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
