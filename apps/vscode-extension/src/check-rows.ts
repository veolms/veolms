import type { CheckResult } from "@veolms/code-checker";

import type { Attempt } from "./attempts.ts";
import { jumpTarget } from "./jump-target.ts";
import { pretty, readFailure } from "./pretty.ts";
import type { RunState } from "./run-check.ts";

/** One check as the Lab panel lists it. */
export interface CheckRow {
  name: string;
  passed: boolean;
  reason?: string;
  at?: { file: string; line: number };
  /** What the check called or sent, what it wanted and what it got. */
  sent?: string;
  want?: string;
  got?: string;
  /** How the two were compared, when the check's own sentence said it: "Should be". */
  word?: string;
}

const HIDDEN = "This check is hidden, so its details are not shown.";
const REASON_MAX = 200;
const VALUE_MAX = 2000;
const cut = (text: string) =>
  text.length > VALUE_MAX ? `${text.slice(0, VALUE_MAX)} (cut)` : text;

/**
 * "Expected 5, got 0." says it all: the error's own name in front only scares a beginner.
 * A file, package or command the check cannot find says why: Run may have worked with it a moment ago.
 */
export function plainWords(message: string): string {
  // What a check expected is never rewritten, whatever words are in it.
  if (/^(AssertionError: )?Expected\b/.test(message))
    return message.replace(/^AssertionError: /, "");
  if (
    /spawn node ENOENT|\bnode: (command )?not found|'node' is not recognized/.test(
      message,
    )
  )
    return "This code starts the node command, which needs Node.js on your computer. Install it from nodejs.org, then close and reopen VS Code.";
  const missing = /Cannot find (?:module|package) '([^']+)'/.exec(message)?.[1];
  if (missing) {
    // Imported files are named by their full path in the checker's own folder.
    const full = /^(?:[a-z]:)?[\\/]/i.test(missing);
    const name = full ? missing.split(/[\\/]/).at(-1) : missing;
    return full || missing.startsWith(".")
      ? `Cannot find '${name}'. Check its name. Checks see only this lab's own files, not files you add.`
      : `Cannot find '${name}'. Checks see only this lab's own files, not npm packages.`;
  }
  return message;
}

/** Why it failed, as one short line. */
function reason(r: CheckResult, showHiddenInputs: boolean): string | undefined {
  if (r.hidden && !showHiddenInputs) return HIDDEN;
  const said =
    r.expected !== undefined
      ? `Expected ${r.expected}, got ${r.actual ?? "nothing"}`
      : plainWords(r.message ?? "");
  const line = said.replace(/\s+/g, " ").trim().replace(/\.$/, "");
  if (!line) return undefined;
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 1)}…` : line;
}

/** The row of one result, without a place to jump to. */
export function checkRow(r: CheckResult, showHiddenInputs: boolean): CheckRow {
  const why = r.passed ? undefined : reason(r, showHiddenInputs);
  const show = !r.hidden || showHiddenInputs;
  // A script check has no values of its own: they are in its sentence.
  const said =
    show && !r.passed && r.expected === undefined
      ? readFailure(r.message ?? "")
      : undefined;
  const want = r.expected ?? said?.want;
  const got = r.actual ?? said?.got;
  return {
    name: r.name,
    passed: r.passed,
    ...(why && { reason: why }),
    ...(show && r.call !== undefined && { sent: cut(r.call) }),
    ...(show && want !== undefined && { want: cut(pretty(want)) }),
    ...(show && got !== undefined && { got: cut(pretty(got)) }),
    ...(said && { word: said.word }),
  };
}

/** The results a run or an attempt shows: the learner's own, except where the server disagreed. */
export function resultsShown(
  status: Attempt["status"],
  own: CheckResult[],
  server: Attempt["server"],
): CheckResult[] {
  // Only the learner's own carry expected, actual and line.
  return status === "different" ? (server?.results ?? []) : own;
}

/** The failing check that is open on the lab screen. */
export const firstFailing = (s: Extract<RunState, { phase: "finished" }>) =>
  resultsShown(s.status, s.report.results, s.server).find((r) => !r.passed);

export function checkRows(
  s: Extract<RunState, { phase: "finished" }>,
): CheckRow[] {
  return resultsShown(s.status, s.report.results, s.server).map((r) => {
    const at = r.passed ? undefined : jumpTarget(r, s);
    return { ...checkRow(r, s.showHiddenInputs), ...(at && { at }) };
  });
}
