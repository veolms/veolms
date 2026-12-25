/**
 * Runs code an AI wrote, locked in with `bwrap`: it sees Node.js and its own
 * files, but no network, no home folder and nothing of this shell.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { CheckInput, CheckReport } from "@veolms/code-checker";
import type { CheckLabInput, CodingFile } from "@veolms/contracts";

import { buildCheckInput } from "../../../src/modules/coding-practice/check/check-input.ts";
import { DEFAULT_CODING_SETTINGS } from "../../../src/modules/coding-practice/shared/coding.suite.ts";
import type { Question } from "./drafts.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../../..");
const NODE = path.dirname(path.dirname(process.execPath));
const MOST_OUTPUT = 100_000;

export interface LockedRun {
  out: string;
  /** False when it was stopped: too long, too much output or memory. */
  ended: boolean;
  exitCode: number | null;
}

const readOnly = (folder: string) => ["--ro-bind", folder, folder];

/** Runs the first of the files; null where code cannot be locked in. */
export async function runLocked(
  files: Record<string, string>,
  { timeoutMs = 5000, see = [] }: { timeoutMs?: number; see?: string[] } = {},
): Promise<LockedRun | null> {
  const folder = await mkdtemp(path.join(tmpdir(), "draft-code-"));
  try {
    for (const [name, content] of Object.entries(files))
      await writeFile(path.join(folder, name), content);
    const child = spawn(
      "bwrap",
      [
        ...["--unshare-all", "--die-with-parent", "--new-session"],
        ...["--clearenv", "--setenv", "PATH", path.join(NODE, "bin")],
        ...readOnly("/usr"),
        ...["/lib", "/lib64"].flatMap((link) =>
          existsSync(link) ? ["--symlink", `usr${link}`, link] : [],
        ),
        ...["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"],
        ...[NODE, ...see].flatMap(readOnly),
        ...["--ro-bind", folder, "/work", "--chdir", "/tmp"],
        ...[process.execPath, "--max-old-space-size=256"],
        `/work/${Object.keys(files)[0]!}`,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    let complaint = "";
    let ended = true;
    // With it goes all it started: they live in its own process space.
    const stop = () => {
      ended = false;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(stop, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (part: string) => {
      if (out.length < MOST_OUTPUT) out += part;
      else if (ended) stop();
    });
    child.stderr.setEncoding("utf8").on("data", (part: string) => {
      complaint = (complaint + part).slice(-MOST_OUTPUT);
    });
    const exitCode = await new Promise<number | null>((end) =>
      child.on("error", () => end(-1)).on("close", end),
    );
    clearTimeout(timer);
    if (exitCode === -1 || complaint.startsWith("bwrap:")) return null;
    // Node.js that ran out of memory did not end by itself either.
    if (out.length >= MOST_OUTPUT || (exitCode ?? 128) >= 128) ended = false;
    return { out, ended, exitCode };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const FENCED = /```(\w*)[^\n]*\n(.*?)```/gsu;
const JAVASCRIPT = ["", "js", "javascript", "mjs", "cjs", "node"];
const FILLING = new Set(["then", "and", "first", "finally", "it", "prints"]);
/** "`a`, then `b`" and "a\nb" are the same output. */
const sameOutput = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}_$.-]+/gu) ?? [])
    .filter((word) => !FILLING.has(word))
    .join(" ");

/**
 * Whether what a question's code really prints is its right answer; null
 * when the question does not ask what some JavaScript prints.
 */
export async function answerOf(
  question: Question,
): Promise<"right" | "wrong" | "unclear" | null> {
  if (question.questionType !== "single_choice") return null;
  const blocks = [...question.prompt.matchAll(FENCED)];
  const words = question.prompt.replace(FENCED, "");
  if (
    blocks.length !== 1 ||
    !JAVASCRIPT.includes(blocks[0]![1]!.toLowerCase()) ||
    !/\bprint|\blog(?:s|ged)?\b|\boutputs?\b|\bconsole\b/iu.test(words)
  )
    return null;
  const code = blocks[0]![2]!;
  const isModule =
    /\bES ?modules?\b|\bESM\b|\.mjs\b/iu.test(words) ||
    /^\s*(?:import|export)\s/mu.test(code);
  const run = await runLocked({ [isModule ? "a.mjs" : "a.cjs"]: code });
  if (!run?.ended) return run && "unclear";
  const printed = sameOutput(run.out);
  const said = question.options.find(
    (option) => printed !== "" && sameOutput(option.text) === printed,
  );
  if (!said) return "unclear";
  return said.isCorrect ? "right" : "wrong";
}

/** The names in a test file; the page finds them when a creator publishes. */
function testsIn(source: string) {
  const seen = new Map<string, number>();
  return [
    ...source.matchAll(
      /\btest(\.hidden)?\s*\(\s*(["'`])((?:\\.|(?!\2).)*)\2/gsu,
    ),
  ].map(([, hidden, , name]) => {
    // As in the checker (code-checker, sandbox/shared.js).
    const slug =
      name!
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, "-")
        .replace(/^-+|-+$/gu, "")
        .slice(0, 60) || "test";
    const times = (seen.get(slug) ?? 0) + 1;
    seen.set(slug, times);
    return {
      id: times > 1 ? `${slug}-${times}` : slug,
      name: name!,
      hidden: hidden !== undefined,
    };
  });
}

const checker = path.join(ROOT, "packages/code-checker/src");
const RUN_LAB = `import { readFileSync } from "node:fs";
import { runChecks } from ${JSON.stringify(path.join(checker, "index.ts"))};
const inputs = JSON.parse(readFileSync("/work/labs.json", "utf8"));
const reports = [];
for (const input of inputs)
  reports.push(await runChecks(input, { node: process.execPath, harness: ${JSON.stringify(path.join(checker, "harness.ts"))} }));
console.log(JSON.stringify(reports));`;

/** Runs a lab's tests on its answer and on its starter; null: not run. */
export async function labWorks(
  lab: CheckLabInput,
): Promise<{ answerPasses: boolean; starterFails: boolean } | null> {
  const { kind } = lab;
  // These need a browser.
  if (kind !== "function" && kind !== "node") return null;
  const content = {
    ...lab,
    settings: DEFAULT_CODING_SETTINGS,
    tests:
      lab.tests.format === "script"
        ? { ...lab.tests, tests: testsIn(lab.tests.source) }
        : lab.tests,
  };
  const answered = new Set(lab.solutionFiles.map((file) => file.path));
  const inputOf = (files: CodingFile[]): CheckInput =>
    buildCheckInput(kind, content, files);
  const run = await runLocked(
    {
      "run.mjs": RUN_LAB,
      "labs.json": JSON.stringify([
        inputOf([
          ...lab.starterFiles.filter((file) => !answered.has(file.path)),
          ...lab.solutionFiles,
        ]),
        inputOf(lab.starterFiles),
      ]),
    },
    {
      timeoutMs: 60_000,
      see: ["node_modules", "packages/code-checker", "packages/contracts"].map(
        (folder) => path.join(ROOT, folder),
      ),
    },
  );
  if (!run?.ended || run.exitCode !== 0) return null;
  const [answer, starter] = JSON.parse(run.out) as CheckReport[];
  if (answer!.error || starter!.error) return null;
  const passes = ({ results }: CheckReport) =>
    results.length > 0 && results.every((result) => result.passed);
  return { answerPasses: passes(answer!), starterFails: !passes(starter!) };
}
