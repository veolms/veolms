import { academyName } from "../../store/academyBrand";
import type { CodingTestResult } from "@veolms/contracts";
import type { RunReport } from "../runner/runner";

export const checkingText = () => `Checking your code on ${academyName()}…`;
export const differentText = () =>
  `${academyName()} got a different result. The failing tests below are from ${academyName()}.`;
export const couldNotCheckText = () =>
  `${academyName()} could not check this submit. Submit again.`;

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
            // What this device saw is not what the server saw.
            actual: undefined,
            value: undefined,
          }
        : test;
    }),
  };
}
