import { fileURLToPath } from "node:url";
import { runChecks, type CheckInput } from "@veolms/code-checker";
import { resultsFromReport } from "./check-input.ts";
import { CheckUnavailableError, type CodeCheckRunner } from "./check-runner.ts";
import { runFromResults } from "./trust-runner.ts";

const harness = fileURLToPath(
  import.meta.resolve("@veolms/code-checker/harness"),
);

async function report(input: CheckInput) {
  const made = await runChecks(input, { node: process.execPath, harness });
  if (made.error) throw new CheckUnavailableError(made.error);
  return made;
}

/** Runs the learner's code in a child of this process (no env: only PATH and the like). */
export const inProcessRunner: CodeCheckRunner = {
  kind: "in-process",
  report,
  async check(input: CheckInput) {
    const made = await report(input);
    const broken = made.results.find((result) => result.broken);
    if (broken) throw new CheckUnavailableError(broken.message);
    return runFromResults(
      resultsFromReport(input.tests, made),
      process.version,
    );
  },
};
