import type { CodingTestResult } from "@veolms/contracts";
import type { CheckInput } from "@veolms/code-checker";
import type { CheckRun, CodeCheckRunner } from "./check-runner.ts";

export function runFromResults(
  results: CodingTestResult[],
  nodeVersion: string,
): CheckRun {
  const failedTestIds = results.filter((r) => !r.passed).map((r) => r.id);
  return {
    results,
    passedCount: results.length - failedTestIds.length,
    totalCount: results.length,
    failedTestIds,
    nodeVersion,
  };
}

export const trustRunner: CodeCheckRunner = {
  kind: "trust",
  check: async (_input: CheckInput, client) => runFromResults(client, "client"),
};
