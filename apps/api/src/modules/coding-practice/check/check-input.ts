import type {
  CodingFile,
  CodingTests,
  CodingTestResult,
} from "@veolms/contracts";
import type { CheckInput, CheckReport } from "@veolms/code-checker";
import { expectedTests, type CodingContent } from "../shared/coding.suite.ts";

/** The learner's files, then read-only, then hidden support files. The suite wins on a clash, like the extension. */
export function buildCheckInput(
  kind: "function" | "node",
  content: CodingContent,
  learnerFiles: CodingFile[],
): CheckInput {
  const readOnly = content.starterFiles.filter((f) => f.readOnly && !f.hidden);
  const hidden = content.starterFiles.filter((f) => f.hidden);
  const suitePaths = new Set([...readOnly, ...hidden].map((f) => f.path));
  return {
    kind,
    files: [
      ...learnerFiles.filter((f) => !suitePaths.has(f.path)),
      ...readOnly,
      ...hidden,
    ],
    entry: content.entry,
    tests: content.tests,
  };
}

/** A checker report as submit results, in suite order; a test it did not report failed. */
export function resultsFromReport(
  tests: CodingTests,
  report: CheckReport,
): CodingTestResult[] {
  const byId = new Map(report.results.map((r) => [r.id, r]));
  return expectedTests(tests).map(({ id }) => {
    const r = byId.get(id);
    if (!r) return { id, passed: false, ms: 0, message: "Not run." };
    return {
      id,
      passed: r.passed,
      ms: Math.round(Math.min(60_000, Math.max(0, r.ms))),
      ...(r.message ? { message: r.message.slice(0, 500) } : {}),
    };
  });
}
