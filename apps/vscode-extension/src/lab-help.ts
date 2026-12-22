import type { CodingHint } from "@veolms/contracts";

import type { Attempt } from "./attempts.ts";
import type { KnownState, LabSuite } from "./lab-suite.ts";

/** The server's count, or the learner's own failed runs here, whichever is higher. */
export function failedCount(
  attempts: Pick<Attempt, "passed" | "total" | "status">[],
  known?: KnownState,
): number {
  // A restored ("local") attempt was never a run of this learner's here.
  const local = attempts.filter(
    (a) => a.status !== "local" && a.total > 0 && a.passed < a.total,
  ).length;
  return Math.max(known?.failedAttempts ?? 0, local);
}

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
  /** A failed try already counts toward `left`. */
  counted?: boolean;
};

export function hintRows(
  hints: CodingHint[],
  failed: number,
  passed: boolean,
): HintRow[] {
  return hints.map((h, i) =>
    passed || failed >= h.unlockAfterFailedSubmits
      ? { n: i + 1, body: h.body }
      : {
          n: i + 1,
          left: h.unlockAfterFailedSubmits - failed,
          ...(failed > 0 && { counted: true }),
        },
  );
}

export type AnswerState =
  | { state: "none" }
  | { state: "locked"; reason: string }
  | { state: "ready" }
  | { state: "offline" };

// "See the answer" readiness uses the server's count only (known.failedAttempts); hints may use the local count too.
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
