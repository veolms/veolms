/**
 * What "Try it" is for a lab, and the example it starts with: both are read
 * from the lab's own checks, so the example is one that works. Pure.
 */

import type { LabSuite } from "./lab-suite.ts";

export type TryKind =
  /** The checks start the learner's code as a web server. */
  | { kind: "server" }
  /** The checks hand a request to the learner's function: no server runs. */
  | {
      kind: "request";
      fn: string;
      /** What the function calls the address. */
      key: "path" | "url";
      method: "GET" | "POST";
      path: string;
      /** The checks send a body too. */
      body: boolean;
    }
  /** The learner's own functions, called with any values. */
  | { kind: "call"; name?: string; example: string }
  /** A program: the command that starts it. */
  | { kind: "program"; example: string };

/** The code with the insides of strings, comments and patterns blanked, so only its shape is left; every place keeps its number. */
export const shapeOf = (code: string): string =>
  code.replace(
    /\/\/[^\n]*|\/\*[^]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\[^])*`|(?<=[(,=:[!&|?{};\n]\s*)\/(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/g,
    (part) => (/^\/[/*]/.test(part) ? " " : "_").repeat(part.length),
  );

/** Where the bracket opened at `from` closes. */
function closeOf(shape: string, from: number): number {
  let depth = 0;
  for (let i = from; i < shape.length; i++) {
    if ("([{".includes(shape[i]!)) depth++;
    else if (")]}".includes(shape[i]!) && --depth === 0) return i;
  }
  return shape.length;
}

/** The statements of a piece of code, one text each. */
function statements(code: string): string[] {
  const shape = shapeOf(code);
  const out: string[] = [];
  let start = 0;
  const end = (at: number) => {
    // A remark at the end of the line belongs to it.
    at += /^[^\S\n]*\/\/[^\n]*/.exec(code.slice(at))?.[0].length ?? 0;
    const text = code.slice(start, at).trim();
    if (text) out.push(text);
    start = at;
  };
  for (let i = 0; i < shape.length; i++) {
    if ("([{".includes(shape[i]!)) i = closeOf(shape, i);
    // A block ends without a semicolon, at the end of its line.
    if (
      shape[i] === ";" ||
      (shape[i] === "}" &&
        /^[^\S\n]*(\n|$)/.test(shape.slice(i + 1)) &&
        /^\s*(async\s+function|function|class|if|for|while|try)\b/.test(
          shape.slice(start),
        ))
    ) {
      end(i + 1);
      i = start - 1;
    }
  }
  end(code.length);
  return out;
}

const LAB_FILE = /\brequire\(\s*["']\.{1,2}\/|\bfrom\s*["']\.{1,2}\//;
/** `const { a, b } = require("./index.js")`: "Try it" has those names already. */
const NAMES =
  /^(?:\/\/[^\n]*\s*)*(?:(?:const|let|var)\s*\{([\w$,\s]*)\}\s*=\s*require\(|import\s*\{([\w$,\s]*)\}\s*from)/;
const namesIn = (statement: string): string[] => {
  const m = LAB_FILE.test(statement) ? NAMES.exec(statement) : null;
  return (m?.[1] ?? m?.[2] ?? "").split(/[\s,]+/).filter(Boolean);
};

/** What a statement declares. */
const declares = (statement: string): string[] => {
  const m =
    /^(?:\s|\/\/[^\n]*\n)*(?:(?:const|let|var)\s+(?:([\w$]+)|[{[]([^}\]=]*)[}\]])|(?:async\s+)?function\s*\*?\s*([\w$]+)|class\s+([\w$]+))/.exec(
      statement,
    );
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? m?.[4] ?? "").match(/[\w$]+/g) ?? [];
};

const uses = (code: string, name: string) =>
  new RegExp(`(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$])`).test(code);

const outdent = (text: string): string => {
  const lines = text.split("\n");
  const indent = Math.min(
    ...lines
      .slice(1)
      .filter((l) => l.trim())
      .map((l) => l.length - l.trimStart().length),
  );
  return [
    lines[0],
    ...lines.slice(1).map((l) => l.slice(Math.min(indent, l.length))),
  ].join("\n");
};

/** The learner sees one check's own steps, up to the first value it looks at. */
function stepsOf(source: string): string | undefined {
  const shape = shapeOf(source);
  const test = /(?:^|\n)\s*(?:test|it)\s*\(/.exec(shape);
  if (!test) return undefined;
  const open = shape.indexOf("(", test.index);
  const arrow = shape.indexOf("=>", open);
  const block = shape.indexOf("{", arrow);
  if (arrow < 0 || arrow > closeOf(shape, open) || block < 0) return undefined;
  const steps: string[] = [];
  for (const step of statements(
    source.slice(block + 1, closeOf(shape, block)),
  )) {
    const inside = shapeOf(step);
    const expect = /\bexpect\s*\(/.exec(inside);
    if (!expect) {
      if (!namesIn(step).length) steps.push(step);
      continue;
    }
    // A loop or a condition around the look at the value is not one line to try.
    if (/^(for|while|if)\b/.test(step)) return undefined;
    const from = expect.index + expect[0].length;
    const inBrackets = step.slice(from, closeOf(inside, from - 1)).trim();
    // `expect(() => f("bad")).toThrow()`: what is in the arrow is what to try.
    const arrow = /^(?:async\s*)?\(\s*\)\s*=>\s*(?:\{([^]*)\}|([^]*))$/.exec(
      inBrackets,
    );
    const looked = (arrow?.[1] ?? arrow?.[2] ?? inBrackets).trim();
    // `const result = f(1); expect(result.status)`: the whole result says more.
    const last = /^const\s+([\w$]+)\s*=\s*([^]+?);?(?:\s*\/\/.*)?$/.exec(
      steps.at(-1) ?? "",
    );
    if (last && new RegExp(`^${last[1]}(?![\\w$])`).test(looked))
      steps.splice(-1, 1, last[2]!);
    else steps.push(looked);
    break;
  }
  if (!steps.length) return undefined;
  // What the steps lean on from the top of the file goes along, in its own order.
  const top = statements(source).filter(
    (s) => declares(s).length && !namesIn(s).length,
  );
  const needed = new Set<string>();
  const look = (code: string) => {
    for (const s of top)
      if (!needed.has(s) && declares(s).some((n) => uses(code, n))) {
        needed.add(s);
        look(s);
      }
  };
  look(steps.join("\n"));
  return [...top.filter((s) => needed.has(s)), ...steps]
    .map(outdent)
    .join("\n");
}

const word = (text: string) =>
  /^[^\s"']+$/.test(text)
    ? text
    : text.includes('"')
      ? `'${text}'`
      : `"${text}"`;

/** What is between the quotes of a string in code, with its escapes read. */
const unquoted = (inside: string): string => {
  try {
    return JSON.parse(
      `"${inside.replace(/\\'/g, "'").replace(/(?<!\\)"/g, '\\"')}"`,
    ) as string;
  } catch {
    return inside;
  }
};

/** The first command a check runs, as it is typed in a terminal. */
function commandOf(source: string, entry: string): string {
  const shape = shapeOf(source);
  const text = (code: string): string | undefined => {
    const own = /^\s*(["'])(.*)\1\s*$/.exec(code);
    if (own) return unquoted(own[2]!);
    const name = /^\s*([\w$]+)\s*$/.exec(code)?.[1];
    const set =
      name &&
      new RegExp(
        `\\b(?:const|let|var)\\s+${name.replaceAll("$", "\\$")}\\s*=\\s*(["'])(.*?)\\1`,
      ).exec(source)?.[2];
    return set === undefined || name === undefined ? undefined : unquoted(set);
  };
  const list = (from: number): string[] => {
    const parts: string[] = [];
    let at = from + 1;
    // In the shape a comma inside a string is gone.
    for (const part of shape.slice(at, closeOf(shape, from)).split(",")) {
      parts.push(source.slice(at, at + part.length));
      at += part.length + 1;
    }
    return parts.filter((part) => part.trim());
  };
  const run = /\brun\s*\(\s*\[/.exec(shape);
  const args = run
    ? list(run.index + run[0].length - 1).map((part) => text(part))
    : [];
  // A value worked out in the check is not known here: the command stops before it.
  const known = args.slice(
    0,
    args.includes(undefined) ? args.indexOf(undefined) : undefined,
  );
  const env = /\benv\s*:\s*\{/.exec(shape);
  const settings = env
    ? list(env.index + env[0].length - 1).flatMap((part) => {
        const [, name, value] = /^\s*(\w+)\s*:([^]*)$/.exec(part) ?? [];
        const said = value && text(value);
        return name && said !== undefined ? [`${name}=${word(said!)}`] : [];
      })
    : [];
  return [
    ...settings,
    "node",
    word(entry),
    ...known.map((arg) => word(arg!)),
  ].join(" ");
}

/** Checks the learner may not see give no example. */
const visible = (source: string): string => {
  const shape = shapeOf(source);
  let out = "";
  let from = 0;
  for (const m of shape.matchAll(/\b(?:test|it)\s*\.\s*hidden\s*\(/g)) {
    if (m.index < from) continue;
    out += source.slice(from, m.index);
    from = closeOf(shape, m.index + m[0].length - 1) + 1;
  }
  return out + source.slice(from);
};

export function tryKind(suite: Pick<LabSuite, "tests" | "entry">): TryKind {
  const { tests, entry } = suite;
  if (tests.format === "cases") {
    const name = entry.name ?? "";
    const args = tests.cases.find((c) => !c.hidden)?.args ?? [];
    return {
      kind: "call",
      ...(name && { name }),
      example: `${name}(${args.map((a) => JSON.stringify(a)).join(", ")})`,
    };
  }
  if (/\bserver\s*\(/.test(shapeOf(tests.source))) return { kind: "server" };
  const source = visible(tests.source);
  const names = [...source.matchAll(/^[^\S\n]*(?:const|let|var|import)\b.*$/gm)]
    .map((m) => namesIn(m[0].trim()))
    .flat();
  const asked =
    /(?<![\w$.])([\w$]+)\(\s*\{\s*method:\s*["'](GET|POST)["'],\s*(path|url):\s*["']([^"'\n]*)["']/.exec(
      source,
    );
  if (asked && names.includes(asked[1]!)) {
    const [, fn, method, key, path] = asked as unknown as [
      string,
      string,
      "GET" | "POST",
      "path" | "url",
      string,
    ];
    return {
      kind: "request",
      fn,
      key,
      method,
      path,
      body: new RegExp(
        `(?<![\\w$.])${fn.replaceAll("$", "\\$")}\\(\\s*\\{[^}]*\\bbody\\b`,
      ).test(source),
    };
  }
  if (!LAB_FILE.test(source))
    return { kind: "program", example: commandOf(source, entry.file) };
  return {
    kind: "call",
    ...(entry.name && { name: entry.name }),
    example: stepsOf(source) ?? `${names[0] ?? entry.name ?? ""}()`,
  };
}
