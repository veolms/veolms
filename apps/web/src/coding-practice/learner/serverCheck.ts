import type { CodingExerciseKind, CodingTestResult } from "@veolms/contracts";
import type { RunReport } from "../runner/runner";

// The web's page titles spell the academy's name out the same way (root.tsx).
const ACADEMY = "ProCodrr";

export const CHECKING_TEXT = `Checking your code on ${ACADEMY}…`;
export const DIFFERENT_TEXT = `${ACADEMY} got a different result. The failing tests below are from ${ACADEMY}.`;
export const COULD_NOT_CHECK_TEXT = `${ACADEMY} could not check this submit. Submit again.`;

/** How long the page waits for a check (looking every 10 s) before it gives up. */
export const CHECK_GIVE_UP_MS = 2 * 60_000;

/** Node and function labs: the server re-runs a claimed pass before it counts. */
export const serverChecksLab = (kind: CodingExerciseKind) =>
  kind === "function" || kind === "node";

/** A run that passed here, with the tests the server failed shown as failed. */
export function withServerResults(
  report: RunReport,
  results: CodingTestResult[],
): RunReport {
  const server = new Map(results.map((result) => [result.id, result]));
  return {
    ...report,
    tests: report.tests.map((test) => {
      const theirs = server.get(test.id);
      return theirs && !theirs.passed
        ? {
            ...test,
            status: "failed" as const,
            message: theirs.message ?? test.message,
          }
        : test;
    }),
  };
}
