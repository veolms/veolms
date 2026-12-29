/**
 * The program behind "Try it". It loads the lab's entry the way the checks do
 * (packages/code-checker/src/harness.ts), so code that works here works there,
 * and runs what was typed with everything the entry exports in reach. The last
 * thing typed is the value, as in a console.
 */

import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { relative } from "node:path";
import { inspect, isDeepStrictEqual } from "node:util";

import { loadCompiler, needsCompile } from "@veolms/code-checker/compile";

import { shapeOf } from "./try-example.ts";
import type { Said } from "./try-run.ts";

export type Asked = {
  /** Absolute path. */
  entry: string;
  folder: string;
  /** Finds the function of a script that exports nothing. */
  name?: string;
  text: string;
  /** The longest value to send back. */
  kept: number;
};

type Loaded = NodeJS.Module & { veoTry?: unknown };

const SOURCES = [".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx"];

// Learner code may replace these.
const { stdout, stderr } = process;
const out = stdout.write.bind(stdout);
const err = stderr.write.bind(stderr);
const post = process.send!.bind(process);
const hangUp = process.disconnect.bind(process);

/** What the typed code can use, by name. */
type Loads = {
  all: Record<string, unknown>;
  /** Names of an ES module whose value may change: read each time, as an import is. */
  live: object;
  require: NodeJS.Require;
};

async function load(asked: Asked, folder: string): Promise<Loads> {
  const { name } = asked;
  const require = createRequire(asked.entry);
  // Spelled as require spells it: it follows links.
  const entry = realpathSync(asked.entry);
  // Fetched first: require cannot wait.
  const compile = await loadCompiler();
  const named = name
    ? `\n;try{module.veoTry=typeof ${name}!=="undefined"?${name}:undefined}catch{}`
    : "";
  for (const ext of SOURCES)
    require.extensions[ext] = (module, file) => {
      const source = readFileSync(file, "utf8");
      const own = relative(folder, file).replaceAll("\\", "/");
      const code =
        !own.includes("node_modules/") && needsCompile(own, source)
          ? compile(own, source)
          : source;
      (
        module as unknown as { _compile(code: string, file: string): void }
      )._compile(file === entry ? code + named : code, file);
    };
  const exported = require(entry);
  const own = exported?.__esModule ? exported.default : exported;
  const all = {
    ...exported,
    ...(typeof own === "object" ? own : {}),
  } as Record<string, unknown>;
  if (typeof own === "function") all[name || own.name] = own;
  const found = (require.cache[entry] as Loaded | undefined)?.veoTry;
  if (name && found !== undefined) all[name] = found;
  delete all.require;
  const live = Object.create(null) as object;
  if (exported?.__esModule)
    for (const key of Object.keys(exported))
      if (key in all && typeof all[key] !== "function") {
        delete all[key];
        Object.defineProperty(live, key, {
          get: () => exported[key],
          // As a real import: only its own file changes it.
          set() {
            throw new TypeError(
              `${key} is an import: only its own file can change it`,
            );
          },
        });
      }
  return { all, live, require };
}

const Async = (async () => {}).constructor as new (
  ...parts: string[]
) => (...values: unknown[]) => Promise<unknown>;

const parses = (make: () => unknown): boolean => {
  try {
    return !!make();
  } catch {
    return false;
  }
};

/** The typed code as a function; throws when it is not code. */
function typedCode(text: string, names: string[]) {
  const make = (body: string) =>
    new Async(
      "require",
      "veoLive",
      ...names,
      `with (veoLive) { return (async () => {${body}\n})(); }`,
    );
  const whole = make(text);
  // By the shape: a remark may follow the last semicolon.
  const all = text.trim();
  const code = all.slice(0, shapeOf(all).replace(/[;\s]+$/, "").length);
  // Without what is inside strings and remarks.
  const shape = shapeOf(code);
  // The shortest end that is a whole value is the value.
  const cuts = [0, ...[...shape.matchAll(/[\n;]/g)].map((m) => m.index + 1)];
  for (const cut of cuts.reverse()) {
    const head = code.slice(0, cut);
    const tail = code.slice(cut);
    // A line that starts with one of these goes on from the line before it.
    const goesOn =
      shape[cut - 1] === "\n" &&
      /^(?!\+\+|--)[-+([/`]/.test(
        code.slice(cut + /^\s*/.exec(shape.slice(cut))![0].length),
      ) &&
      !/[;}]\s*$/.test(shape.slice(0, cut));
    // What is left before it must be whole too: not `for (...)` without its body.
    if (goesOn || !parses(() => make(head))) continue;
    try {
      return make(`${head}\nreturn (${tail}\n)`);
    } catch {
      // Not a value from here on.
    }
  }
  return whole;
}

/** An error in a sentence, with the learner's own file and line. */
function saidOf(error: unknown, folder: string): string {
  const e = error as Partial<Error> & {
    problem?: { file: string; line?: number };
  };
  if (typeof e?.message !== "string") return `Thrown: ${inspect(error)}`;
  const at = (file: string, line: string | number) =>
    `\n\n${file.replaceAll("\\", "/")}, line ${line}`;
  // It names its kind itself.
  if (e.problem)
    return (
      e.message + (e.problem.line ? at(e.problem.file, e.problem.line) : "")
    );
  const places = String(e.stack)
    .split("\n")
    .filter((l) => l.includes(folder))
    .flatMap((l) => {
      const place = /^[\\/](.+?):(\d+)/.exec(
        l.slice(l.indexOf(folder) + folder.length),
      );
      return place ? [place] : [];
    });
  const place =
    places.find(([, file]) => !file!.includes("node_modules")) ?? places[0];
  return `${e.name ?? "Error"}: ${e.message}${place ? at(place[1]!, place[2]!) : ""}`;
}

let answered = false;
/** What was printed goes out first. Then nothing keeps this open but the learner's own code. */
function answer(said: Said): void {
  if (answered) return;
  answered = true;
  out("", () => err("", () => post(said, () => hangUp())));
}

// Not once: listening is what keeps this open until the answer is out.
process.on("message", async (asked: Asked) => {
  const folder = realpathSync(asked.folder);
  const fail = (error: unknown) => {
    const said = saidOf(error, folder);
    if (answered) err(`${said}\n`);
    else answer({ error: said });
  };
  process.on("uncaughtException", fail);
  process.on("unhandledRejection", fail);
  try {
    const { all, live, require } = await load(asked, folder);
    // An export called "delete" cannot be typed as a name.
    const names = Object.keys(all).filter(
      (k) => /^[\w$]+$/.test(k) && parses(() => new Async(k, "")),
    );
    let run;
    try {
      run = typedCode(asked.text, names);
    } catch (error) {
      const { name, message } = error as Error;
      return answer({ typed: true, error: `${name}: ${message}` });
    }
    const value = await run(require, live, ...names.map((k) => all[k]));
    let json: string | undefined;
    try {
      const text = JSON.stringify(value);
      if (isDeepStrictEqual(JSON.parse(text), value)) json = text;
    } catch {
      // Not a value JSON can hold: it is shown as Node shows it.
    }
    const status = (value as { status?: unknown } | undefined)?.status;
    answer({
      json: json !== undefined,
      value: (json ?? inspect(value, { depth: 5, breakLength: 60 })).slice(
        0,
        asked.kept,
      ),
      ...(Number.isInteger(status) &&
        (status as number) > 99 &&
        (status as number) < 600 && { status: status as number }),
    });
  } catch (error) {
    fail(error);
  }
});
