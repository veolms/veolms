/** Lays out what a check wanted and got, for the panel, the terminal and the note beside the code. */

/** What the checks print that JSON has no word for. Strings are matched first, so their insides are left alone. */
const NOT_JSON =
  /"(?:[^"\\]|\\.)*"|undefined|NaN|-?Infinity|\[Function [^\]]*\]|\[Circular\]|-?\d+n\b|-0(?![.\d])/g;
const RAW = "\u0000";

const parse = (text: string): { value: unknown } | undefined => {
  try {
    return {
      value: JSON.parse(
        text.replace(NOT_JSON, (word) =>
          word.startsWith('"') ? word : JSON.stringify(RAW + word),
        ),
      ),
    };
  } catch {
    return undefined;
  }
};

/** A list up to this long stays on one line. */
const ONE_LINE = 60;

function lay(value: unknown, indent: string): string {
  if (typeof value === "string" && value.startsWith(RAW)) return value.slice(1);
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const list = Array.isArray(value);
  const inner = `${indent}  `;
  const parts = list
    ? value.map((v) => lay(v, inner))
    : Object.entries(value).map(
        ([key, v]) => `${JSON.stringify(key)}: ${lay(v, inner)}`,
      );
  const [open, close] = list ? "[]" : "{}";
  if (!parts.length) return `${open}${close}`;
  const line = `[${parts.join(", ")}]`;
  if (list && line.length <= ONE_LINE && !line.includes("\n")) return line;
  return `${open}\n${parts.map((p) => inner + p).join(",\n")}\n${indent}${close}`;
}

/** An object or a list with each part on its own line; anything else as it came. */
export function pretty(text: string): string {
  // The checks put text in single quotes: JSON inside it is laid out, and stays text.
  const quoted = /^'([\s\S]*)'$/.exec(text)?.[1];
  const read = parse(quoted ?? text);
  if (typeof read?.value !== "object" || read.value === null) return text;
  const laid = lay(read.value, "");
  return quoted === undefined ? laid : `'${laid}'`;
}

/** One whole value as the checks print it, not words of a sentence. */
const isValue = (text: string) => !!parse(text) || /^'[\s\S]*'$/.test(text);

const COMPARES =
  / to (match|contain|be (?:greater than|at least|less than|at most|close to)|have) (?:property )?/g;

/** What a failed check's own sentence says was wanted and given; undefined for any other sentence. */
export function readFailure(
  message: string,
): { word: string; want: string; got: string } | undefined {
  const said = /^(?:AssertionError: )?Expected ([\s\S]+)\.$/.exec(message)?.[1];
  if (said === undefined) return undefined;
  // The joining words can be inside a value too: they join only where both sides are whole.
  for (const { index, 0: join } of said.matchAll(/, got /g)) {
    const want = said.slice(0, index);
    const got = said.slice(index + join.length);
    if (isValue(want) && isValue(got)) return { word: "Should be", want, got };
  }
  for (const { index, 0: join, 1: verb } of said.matchAll(COMPARES)) {
    const got = said.slice(0, index);
    const want = said.slice(index + join.length);
    if (isValue(got) && (verb === "have" || isValue(want)))
      return { word: `Should ${verb}`, want, got };
  }
  return undefined;
}

/** The lines of a laid-out value, each marked when the other value has no such line. */
export function changedLines(
  text: string,
  other: string,
): { text: string; changed: boolean }[] {
  // shortcut: a line that only moved is not marked; a real diff when lists get long.
  const bare = (line: string) => line.replace(/,$/, "");
  const known = new Set(other.split("\n").map(bare));
  return text
    .split("\n")
    .map((line) => ({ text: line, changed: !known.has(bare(line)) }));
}

/** Node's own words for a crash: the place, the line of code, a "^", the error and its stack. */
const CRASH =
  /^(.+):(\d+)\n(.*)\n\s*\^+\s*\n+([\s\S]*?\S)(?=\n\s+at |\n\nNode\.js|(?![\s\S]))[\s\S]*/m;

/** What a program printed, with a crash told in short: the error, then where in the learner's code it was. */
export const plainCrash = (printed: string): string =>
  printed
    .replace(/\r\n/g, "\n")
    .replace(CRASH, (_, path: string, line: string, code: string, error) =>
      path.startsWith("node:")
        ? error
        : `${error}\n\n${path.split(/[\\/]/).at(-1)}, line ${line}:\n${code.trim()}`,
    );
