import type {
  CodingFile,
  CodingLesson,
  SubmitCodingRequest,
} from "@veolms/contracts";
import type { RunReport, Runner } from "../runner/runner";
import { isUnchanged, parseArgs, type CaseDraft } from "./testcases";
import { editableOnly } from "./useCodingDraft";

/** Merges a checked run and a run of the learner's own cases, in case order. */
export function mergeReports(
  checked: RunReport,
  own: RunReport | null,
  order: string[],
): RunReport {
  if (!own) return checked;
  const rows = new Map(
    [...checked.tests, ...own.tests].map((row) => [row.id, row]),
  );
  return {
    ...checked,
    tests: order.flatMap((id) => {
      const row = rows.get(id);
      return row ? [row] : [];
    }),
    console: [...checked.console, ...own.console].slice(0, 1000),
    problem: checked.problem ?? own.problem,
    errors: [...checked.errors, ...own.errors],
    durationMs: checked.durationMs + own.durationMs,
    finished: checked.finished && own.finished,
    cancelled: checked.cancelled || own.cancelled,
  };
}

/**
 * Runs one lab's tests on the device. "visible" is Run, "all" is Submit.
 * With `caseDrafts` (function questions), Run checks the unchanged examples
 * and only runs the learner's edited and added cases.
 */
export async function runLab(
  runner: Runner,
  lesson: CodingLesson,
  files: CodingFile[],
  scope: "visible" | "all",
  opts: {
    caseDrafts?: CaseDraft[];
    onProgress?: (report: RunReport) => void;
  } = {},
): Promise<RunReport> {
  const { exercise } = lesson;
  const caseDrafts = opts.caseDrafts ?? [];
  const setReport = opts.onProgress;
  const base = {
    kind: exercise.kind,
    files,
    supportFiles: exercise.supportFiles,
    entry: exercise.entry,
    mocks: exercise.settings.mocks,
  };
  // Run on a function question uses the Testcase tab: unchanged
  // examples are checked, edited and added cases only run.
  const casesRun =
    scope === "visible" &&
    exercise.tests.format === "cases" &&
    caseDrafts.length > 0;
  if (casesRun && exercise.tests.format === "cases") {
    const checked = caseDrafts.filter(isUnchanged).map((item) => item.source!);
    const own = caseDrafts.flatMap((item, index) => {
      if (isUnchanged(item)) return [];
      const parsed = parseArgs(item);
      if (!parsed.ok) return [];
      return [
        {
          id: `own:${index + 1}`,
          name: `Case ${index + 1}`,
          args: parsed.args,
          expected: null,
          compare: "deepEqual" as const,
          hidden: false,
        },
      ];
    });
    const order = caseDrafts.map((item, index) =>
      isUnchanged(item) ? item.source!.id : `own:${index + 1}`,
    );
    const checkedReport = await runner.run(
      {
        ...base,
        tests: { format: "cases", cases: checked },
        scope: "visible",
      },
      own.length ? undefined : setReport,
    );
    // Stopped (the learner left): the second half is not started.
    if (checkedReport.cancelled) return checkedReport;
    const ownReport = own.length
      ? await runner.run({
          ...base,
          tests: { format: "cases", cases: own },
          scope: "visible",
          collect: true,
        })
      : null;
    return mergeReports(checkedReport, ownReport, order);
  }
  return runner.run({ ...base, tests: exercise.tests, scope }, setReport);
}

/** One result row per test, as the server records them. */
export function submissionResults(
  report: RunReport,
): SubmitCodingRequest["results"] {
  return report.tests.map((test) => ({
    id: test.id,
    passed: test.status === "passed",
    ms: test.ms,
    message: test.message?.slice(0, 500),
  }));
}

/** What is sent to record a submission of the code that was tested. */
export function submissionBody(
  lesson: CodingLesson,
  files: CodingFile[],
  report: RunReport,
  times?: { solveSeconds: number; activeSeconds: number },
): SubmitCodingRequest {
  const { exercise } = lesson;
  return {
    versionId: exercise.versionId,
    suiteHash: exercise.suiteHash,
    files: editableOnly(files),
    results: submissionResults(report),
    durationMs: report.durationMs,
    // Left out, not 0: a 0 would record a 0-second best solve.
    solveSeconds: times?.solveSeconds,
    activeSeconds: times?.activeSeconds,
  };
}
