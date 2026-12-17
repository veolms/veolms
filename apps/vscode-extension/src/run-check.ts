import { createServer } from "node:net";

import {
  runChecks as realRunChecks,
  type CheckReport,
  type CheckResult,
} from "@veolms/code-checker";
import {
  submitCodingResponseSchema,
  type CodingFile,
  type SubmitCodingRequest,
} from "@veolms/contracts";

import { ApiError, type Api } from "./api.ts";
import type { Attempt, Attempts } from "./attempts.ts";
import type { CheckTerminal } from "./check-terminal.ts";
import { formatChecklist } from "./checklist.ts";
import type { LabState } from "./lab-state.ts";
import { loadSuite, type SuiteStore } from "./lab-suite.ts";

export type RunState =
  | { phase: "idle" }
  | { phase: "running"; done: number; total: number }
  | {
      phase: "finished";
      attempt: Attempt;
      report: CheckReport;
      sent: "sent" | "not-sent";
      /** Where the lab lives and what shows of hidden checks, for results shown beside the code. */
      folder: string;
      entry: string;
      showHiddenInputs: boolean;
    };

/** The shape of vscode.Event, without importing vscode. */
export type StateEvent = (
  listener: (e: { labKey: string; state: RunState }) => void,
) => { dispose(): void };

export interface RunCheckDeps {
  api: Pick<Api, "get" | "post">;
  attempts: Attempts;
  suites: SuiteStore;
  terminal: CheckTerminal;
  harness: string;
  nodePath(): Promise<string>;
  saveFiles(folder: string): Promise<void>;
  readFiles(folder: string, lab: LabState): Promise<CodingFile[]>;
  statusBar: { text: string; show(): void; hide?(): void };
  /** Tells the course list how the lab did. */
  reportResult?(lab: LabState, passed: number, total: number): void;
  /** Replaceable in tests. */
  runChecks?: typeof realRunChecks;
  freePort?(): Promise<number>;
}

const PROGRAM_MS = 1500;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

const failing = (n: number) => `✗ ${n} ${n === 1 ? "check" : "checks"} failing`;

export function createRunCheck(deps: RunCheckDeps) {
  const listeners = new Set<Parameters<StateEvent>[0]>();
  const emit = (labKey: string, state: RunState) =>
    listeners.forEach((l) => l({ labKey, state }));
  const check = deps.runChecks ?? realRunChecks;
  let current: AbortController | undefined;
  // The newest run of each lab, so an older run never ends a newer run's state.
  const owners = new Map<string, AbortController>();
  // The lab whose result the status bar shows.
  let barLab: string | undefined;
  // Ctrl+C in our terminal stops the run in progress.
  deps.terminal.onInterrupt?.(() => current?.abort());

  async function run(lab: LabState, folder: string): Promise<void> {
    current?.abort();
    const mine = (current = new AbortController());
    const { signal } = mine;
    const labKey = `${lab.site}|${lab.assignmentId}`;
    owners.set(labKey, mine);
    let started = false; // "running" was shown for this lab
    let finished = false;
    let keepBar = false; // the bar already says how this run ended
    const say = (...lines: string[]) => deps.terminal.write(lines);
    try {
      deps.terminal.show();
      await deps.saveFiles(folder);
      if (signal.aborted) return;
      let suite;
      try {
        suite = await loadSuite(
          { api: deps.api, store: deps.suites },
          lab.site,
          lab.assignmentId,
        );
      } catch (error) {
        if (signal.aborted) return;
        deps.terminal.clear();
        return say((error as Error).message);
      }
      const files = await deps.readFiles(folder, lab);
      if (signal.aborted) return;
      let node;
      try {
        node = await deps.nodePath();
      } catch (error) {
        if (signal.aborted) return;
        deps.terminal.clear();
        return say((error as Error).message);
      }
      if (signal.aborted) return;
      const total =
        suite.tests.format === "cases"
          ? suite.tests.cases.length
          : suite.tests.tests.length;
      deps.terminal.clear();
      deps.statusBar.text = "Checking…";
      deps.statusBar.show();
      barLab = labKey;
      started = true;
      emit(labKey, { phase: "running", done: 0, total });
      if (suite.kind === "node")
        await deps.terminal.runProgram({
          node,
          folder,
          entry: lab.entry,
          port: await (deps.freePort ?? freePort)(),
          waitMs: PROGRAM_MS,
          signal,
        });
      if (signal.aborted) return;
      let done = 0;
      const report = await check(
        {
          kind: suite.kind,
          files: [...files, ...suite.readOnlyFiles, ...suite.supportFiles],
          entry: suite.entry,
          tests: suite.tests,
        },
        {
          node,
          harness: deps.harness,
          signal,
          onResult: () => {
            deps.statusBar.text = `Checking… ${++done} of ${total}`;
            emit(labKey, { phase: "running", done, total });
          },
        },
      );
      // A newer run took over: this one leaves no attempt and no text.
      if (signal.aborted) return;
      if (report.error && report.results.length === 0) {
        deps.statusBar.text = "✗ Could not run the checks";
        keepBar = true;
        return say(report.error);
      }
      const attempt = await deps.attempts.add(
        labKey,
        files,
        report,
        suite.versionId,
      );
      const passed = report.results.filter((r) => r.passed).length;
      deps.reportResult?.(lab, passed, report.results.length);
      deps.statusBar.text =
        passed === report.results.length
          ? `✓ ${passed} of ${report.results.length}`
          : failing(report.results.length - passed);
      deps.statusBar.show();
      say(
        ...formatChecklist({
          attempt: attempt.n,
          report,
          files: files.map((f) => f.path),
          showHiddenInputs: suite.settings.showHiddenInputs,
        }),
      );
      const body: SubmitCodingRequest = {
        versionId: suite.versionId,
        suiteHash: suite.suiteHash,
        files,
        results: report.results.map(toSubmitted),
        durationMs: Math.min(600_000, Math.round(report.durationMs)),
        // shortcut: the extension keeps no lab timer yet; 0 until it does.
        solveSeconds: 0,
        activeSeconds: 0,
      };
      let sent: "sent" | "not-sent" = "not-sent";
      try {
        const response = await deps.api.post(
          lab.site,
          `/coding-assignments/${encodeURIComponent(lab.assignmentId)}/submissions`,
          submitCodingResponseSchema,
          body,
        );
        await deps.attempts.markSent(labKey, attempt.n, response.passed);
        sent = "sent";
      } catch (error) {
        // Offline is quiet: the attempt waits on this computer.
        if (!(error instanceof ApiError && error.status === 0))
          say(
            "Your result was not sent to the website. It is kept here; run again to retry.",
          );
      }
      emit(labKey, {
        phase: "finished",
        attempt,
        report,
        sent,
        folder,
        entry: lab.entry,
        showHiddenInputs: suite.settings.showHiddenInputs,
      });
      finished = true;
    } finally {
      const newest = current === mine;
      if (newest) current = undefined;
      if (owners.get(labKey) === mine) {
        owners.delete(labKey);
        // No way out leaves the lab stuck on "Checking…".
        if (started && !finished) emit(labKey, { phase: "idle" });
      }
      // A run that ended with no result must not leave another lab's result on show.
      if (newest && !finished && !keepBar) {
        deps.statusBar.hide?.();
        barLab = undefined;
      }
    }
  }

  return {
    run,
    /** The learner moved to this lab: the status bar keeps only its own result. */
    showStatusFor(labKey: string) {
      if (labKey === barLab) deps.statusBar.show();
      else deps.statusBar.hide?.();
    },
    onState: ((listener) => {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    }) as StateEvent,
  };
}

function toSubmitted(r: CheckResult) {
  return {
    id: r.id,
    passed: r.passed,
    ms: Math.min(60_000, Math.round(r.ms)),
    ...(r.message !== undefined && { message: r.message.slice(0, 500) }),
  };
}
