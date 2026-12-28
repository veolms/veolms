/**
 * The program behind "Try it". It loads the lab's entry the way the checks do
 * (packages/code-checker/src/harness.ts), so code that works here works there,
 * and runs what was typed with everything the entry exports in reach. The last
 * thing typed is the value, as in a console.
 */

import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { inspect, isDeepStrictEqual } from "node:util";

import { compileModule, needsCompile } from "@veolms/code-checker/compile";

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

/** The lab's own source files. */
function filesOf(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((f) => {
    if (f.name === "node_modules" || f.name.startsWith(".")) return [];
    const path = join(folder, f.name);
    if (f.isDirectory()) return filesOf(path);
    return SOURCES.includes(extname(f.name)) ? [path] : [];
  });
}

/** The entry's exports by name, and the named function also when it is not exported. */
async function load(asked: Asked): Promise<{
  all: Record<string, unknown>;
  require: NodeJS.Require;
}> {
  const { name } = asked;
  const require = createRequire(asked.entry);
  // Spelled as require spells them: it follows links.
  const entry = realpathSync(asked.entry);
  const folder = realpathSync(asked.folder);
  // The compiler is slow to start and require cannot wait: files that need it go first.
  const compiled = new Map<string, string | Error>();
  for (const file of filesOf(folder)) {
    const source = readFileSync(file, "utf8");
    if (needsCompile(file, source))
      compiled.set(
        file,
        await compileModule(file, source).catch((error: Error) => error),
      );
  }
  const named = name
    ? `\n;try{module.veoTry=typeof ${name}!=="undefined"?${name}:undefined}catch{}`
    : "";
  for (const ext of SOURCES)
    require.extensions[ext] = (module, file) => {
      const code = compiled.get(file) ?? readFileSync(file, "utf8");
      // A mistake in a file counts once that file is used.
      if (code instanceof Error) throw code;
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
  return { all, require };
}

const Async = (async () => {}).constructor as new (
  ...parts: string[]
) => (...values: unknown[]) => Promise<unknown>;

const parses = (...parts: string[]): boolean => {
  try {
    return !!new Async(...parts);
  } catch {
    return false;
  }
};

/** The typed code as a function; throws when it is not code. */
function typedCode(text: string, names: string[]) {
  const make = (body: string) =>
    new Async("require", ...names, `return (async () => {${body}\n})()`);
  const code = text.trim().replace(/[;\s]+$/, "");
  const whole = make(code);
  // The shortest end that is a whole value is the value.
  const cuts = [0, ...[...code.matchAll(/[\n;]/g)].map((m) => m.index + 1)];
  for (const cut of cuts.reverse()) {
    try {
      return make(`${code.slice(0, cut)}\nreturn (${code.slice(cut)}\n)`);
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
  const line = String(e.stack)
    .split("\n")
    .find((l) => l.includes(folder) && /:\d+/.test(l));
  const [, file, at] =
    /([^\\/]+?):(\d+)/.exec(
      line?.slice(line.indexOf(folder) + folder.length) ?? "",
    ) ?? [];
  const where = file
    ? { file, line: at }
    : e.problem?.line
      ? { file: e.problem.file.slice(folder.length + 1), line: e.problem.line }
      : undefined;
  const name = e.problem ? "SyntaxError" : (e.name ?? "Error");
  return `${name}: ${e.message}${where ? `\n\n${where.file}, line ${where.line}` : ""}`;
}

let answered = false;
/** What was printed goes out first. Then nothing keeps this open but the learner's own code. */
function answer(said: Said): void {
  if (answered) return;
  answered = true;
  process.stdout.write("", () =>
    process.stderr.write("", () =>
      process.send!(said, () => process.disconnect()),
    ),
  );
}

// Not once: listening is what keeps this open until the answer is out.
process.on("message", async (asked: Asked) => {
  const folder = realpathSync(asked.folder);
  const fail = (error: unknown) => {
    const said = saidOf(error, folder);
    if (answered) console.error(said);
    else answer({ error: said });
  };
  process.on("uncaughtException", fail);
  process.on("unhandledRejection", fail);
  try {
    const { all, require } = await load(asked);
    // An export called "delete" cannot be typed as a name.
    const names = Object.keys(all).filter(
      (k) => k !== "require" && /^[\w$]+$/.test(k) && parses(k, ""),
    );
    let run;
    try {
      run = typedCode(asked.text, names);
    } catch (error) {
      const { name, message } = error as Error;
      return answer({ typed: true, error: `${name}: ${message}` });
    }
    const value = await run(require, ...names.map((k) => all[k]));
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
