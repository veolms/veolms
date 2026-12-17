import { fileURLToPath } from "node:url";
import { runChecks, type CheckInput } from "@veolms/code-checker";
import { resultsFromReport } from "./check-input.ts";
import { CheckUnavailableError, type CodeCheckRunner } from "./check-runner.ts";
import { runFromResults } from "./trust-runner.ts";

const harness = fileURLToPath(
  import.meta.resolve("@veolms/code-checker/harness"),
);

/** Runs the learner's code in a child of this process (no env: only PATH and the like). */
export const inProcessRunner: CodeCheckRunner = {
  kind: "in-process",
  async check(input: CheckInput) {
    const report = await runChecks(input, { node: process.execPath, harness });
    if (report.error) throw new CheckUnavailableError(report.error);
    return runFromResults(
      resultsFromReport(input.tests, report),
      process.version,
    );
  },
};
