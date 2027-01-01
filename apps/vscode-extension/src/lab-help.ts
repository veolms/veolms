import type { CodingHint } from "@veolms/contracts";

import type { Attempt } from "./attempts.ts";
import type { HintsAt, KnownState, LabSuite } from "./lab-suite.ts";

/** The server's own rule for when a hint may be read. */
export const hintOpen = (h: CodingHint, at: HintsAt): boolean =>
  at.passed || at.failedAttempts >= h.unlockAfterFailedSubmits;

export function labPassed(
  attempts: Pick<Attempt, "status" | "server">[],
  known?: KnownState,
): boolean {
  return (
    known?.passed === true ||
    attempts.some(
      (a) =>
        a.status === "confirmed" &&
        a.server !== undefined &&
        a.server.total > 0 &&
        a.server.passed === a.server.total,
    )
  );
}

export type HintRow = {
  n: number;
  body?: string;
  left?: number;
  /** Open by the server's count, but its text has not been fetched yet. */
  waiting?: boolean;
  /** A failed try already counts toward `left`. */
  counted?: boolean;
};

export function hintRows(
  hints: CodingHint[],
  failed: number,
  passed: boolean,
  /** The counts the stored texts were fetched at; an older copy has none, and full texts. */
  fetchedAt?: HintsAt,
): HintRow[] {
  return hints.map((h, i) => {
    const n = i + 1;
    if (!hintOpen(h, { failedAttempts: failed, passed }))
      return {
        n,
        left: h.unlockAfterFailedSubmits - failed,
        ...(failed > 0 && { counted: true }),
      };
    return !fetchedAt || hintOpen(h, fetchedAt)
      ? { n, body: h.body }
      : { n, waiting: true };
  });
}

export type AnswerState =
  | { state: "none" }
  | { state: "locked"; reason: string }
  | { state: "ready" }
  | { state: "offline" };

export function answerState(
  help: LabSuite["help"],
  failed: number,
  passed: boolean,
  known: KnownState | undefined,
  online: boolean,
): AnswerState {
  if (!help || help.policy === "never") return { state: "none" };
  let locked: string | undefined;
  if (help.policy === "always" || known?.solutionAvailable) locked = undefined;
  else if (help.policy === "after_pass")
    locked = passed ? undefined : "The answer opens when you pass.";
  else if (!passed && failed < help.after) {
    const n = help.after - failed;
    locked = `The answer opens after ${n} more ${n === 1 ? "try" : "tries"}.`;
  }
  if (locked) return { state: "locked", reason: locked };
  return online ? { state: "ready" } : { state: "offline" };
}
