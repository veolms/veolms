import { createServer } from "node:net";

import {
  runChecks as realRunChecks,
  type CheckReport,
  type CheckResult,
} from "@veolms/code-checker";
import { sealAttempt } from "@veolms/code-checker/seal";
import {
  submitCodingResponseSchema,
  type AttemptPlain,
  type CodingFile,
  type SealingKeyResponse,
  type SubmitCodingResponse,
} from "@veolms/contracts";

import type { Api } from "./api.ts";
import {
  answerToStatus,
  type Attempt,
  type AttemptStatus,
  type Attempts,
} from "./attempts.ts";
import type { CheckTerminal } from "./check-terminal.ts";
import { formatChecklist, verdictLines } from "./checklist.ts";
import { FLAVOUR } from "./flavour.ts";
import type { LabState } from "./lab-state.ts";
import { loadSuite, type SuiteStore } from "./lab-suite.ts";
import type { Outbox } from "./outbox.ts";

export type RunState =
  | { phase: "idle" }
  | { phase: "running"; done: number; total: number }
  | {
      phase: "finished";
      attempt: Attempt;
      report: CheckReport;
      status: AttemptStatus;
      /** What ProCodrr found, once it has checked. */
      server?: Attempt["server"];
      /** Where the lab lives and what shows of hidden checks, for results shown beside the code. */
      folder: string;
      entry: string;
      showHiddenInputs: boolean;
    };

/** The shape of vscode.Event, without importing vscode. */
export type StateEvent = (
  listener: (e: { labKey: string; state: RunState }) => void,
) => { dispose(): void };

type Finished = Extract<RunState, { phase: "finished" }>;

export interface RunCheckDeps {
  api: Pick<Api, "get">;
  /** The name learners see; defaults to the flavour's. */
  name?: string;
  /** An attempt's stored status changed with nothing in memory to show it: redraw the strip. */
  refreshStrip?(labKey: string): void;
  /** True while the live stream is open: it tells of a verdict, so nobody polls. */
  streamLive?(): boolean;
  /** Polling uses these; the defaults do not keep the process alive. */
  timers?: { setTimeout(fn: () => void, ms: number): unknown };
  attempts: Attempts;
  outbox: Pick<Outbox, "add" | "flush" | "has" | "pending">;
  /** The key attempts are sealed to; undefined when the site has none. */
  sealingKey(site: string): Promise<SealingKeyResponse | undefined>;
  /** The learner's `node -v`. Defaults to this process's version. */
  nodeVersion?(node: string): Promise<string>;
  suites: SuiteStore;
  terminal: CheckTerminal;
  harness: string;
  nodePath(): Promise<string>;
  saveFiles(folder: string): Promise<void>;
  readFiles(folder: string, lab: LabState): Promise<CodingFile[]>;
  statusBar: { text: string; show(): void; hide?(): void };
  /** Tells the course list how the lab did. */
  reportResult?(lab: LabState, passed: number, total: number): void;
  /** Takes back what the course list was told: the lab has no result to show. */
  clearResult?(lab: LabState): void;
  /** Replaceable in tests. */
  runChecks?: typeof realRunChecks;
  freePort?(): Promise<number>;
}

const PROGRAM_MS = 1500;
const POLL_MS = 10_000;
const POLL_FOR_MS = 120_000;

/** Default timers: a poll never keeps the process alive. */
const timersOf = {
  setTimeout(fn: () => void, ms: number): unknown {
    const handle = setTimeout(fn, ms);
    handle.unref();
    return handle;
  },
};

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

/** A UUIDv7: 48 bits of milliseconds, then the random bits of a v4. */
export function uuidv7(now = Date.now()): string {
  const ms = now.toString(16).padStart(12, "0");
  return `${ms.slice(0, 8)}-${ms.slice(8)}-7${crypto.randomUUID().slice(15)}`;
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
  // Made but not yet sealed (no key yet): kept in memory only, never written unsealed.
  const unsealed = new Map<
    string,
    { labKey: string; site: string; plain: AttemptPlain }
  >();
  const name = deps.name ?? FLAVOUR.displayName;
  const timers = deps.timers ?? timersOf;
  // Whether the status bar has anything to say about `barLab`.
  let barShown = false;
  const setBar = (text: string | undefined) => {
    barShown = text !== undefined;
    if (text === undefined) return deps.statusBar.hide?.();
    deps.statusBar.text = text;
    deps.statusBar.show();
  };
  // The newest finished run of each lab, so a verdict that arrives later can update what shows.
  const shown = new Map<
    string,
    { lab: LabState; state: Finished; node: string; printed?: AttemptStatus }
  >();
  let nodeVersion: string | undefined;
  /** Asked once per session; a failed `node -v` is not kept, so the next run asks again. */
  const learnersNode = async (node: string) => {
    if (nodeVersion !== undefined) return nodeVersion;
    try {
      const v = (
        await (deps.nodeVersion?.(node) ?? Promise.resolve(process.version))
      ).trim();
      return (nodeVersion = v);
    } catch {
      return "";
    }
  };

  /** Seals what has a key now and queues it, then sends what is due. */
  async function flush(): Promise<void> {
    const queued: Array<[string, string]> = [];
    for (const [id, u] of [...unsealed]) {
      const key = await deps.sealingKey(u.site);
      if (!key) continue;
      await deps.outbox.add(
        u.labKey,
        u.site,
        u.plain.assignmentId,
        id,
        sealAttempt(u.plain, key),
      );
      unsealed.delete(id);
      await deps.attempts.setStatus(u.labKey, id, "checking");
      queued.push([u.labKey, id]);
    }
    await deps.outbox.flush();
    // Still queued after the send: nothing was delivered, so it waits.
    for (const [labKey, id] of queued)
      if (await deps.outbox.has(id))
        await deps.attempts.setStatus(labKey, id, "waiting");
  }

  /** Shows what is known of a lab's newest attempt: course list, status bar, terminal, strip. */
  function present(labKey: string, mine = false): void {
    const entry = shown.get(labKey);
    if (!entry) return;
    const { lab, state } = entry;
    const { status, server } = state;
    const results = state.report.results;
    const localPassed = results.length > 0 && results.every((r) => r.passed);
    // Green only from the server's own verdict. A local pass tells the list nothing yet.
    if (status === "confirmed" && server && server.total > 0)
      deps.reportResult?.(lab, server.passed, server.total);
    else if (status === "different") {
      deps.clearResult?.(lab);
      if (server && server.passed < server.total)
        deps.reportResult?.(lab, server.passed, server.total);
    } else if (localPassed) deps.clearResult?.(lab);
    else
      deps.reportResult?.(
        lab,
        results.filter((r) => r.passed).length,
        results.length,
      );
    // A run in progress owns the status bar and the terminal.
    if (!mine && owners.has(labKey)) return;
    if (labKey === barLab) {
      // The server's count once it has answered, else the learner's own.
      const bad =
        status === "confirmed" || status === "different"
          ? server
            ? server.total - server.passed
            : 0
          : results.filter((r) => !r.passed).length;
      setBar(
        status === "checking"
          ? `$(sync~spin) Checking on ${name}`
          : bad > 0
            ? failing(bad)
            : status === "confirmed" && server
              ? `✓ ${server.passed} of ${server.total}`
              : undefined,
      );
      if (entry.printed !== status) {
        entry.printed = status;
        deps.terminal.write(
          verdictLines({
            status,
            name,
            localPassed,
            attempt: state.attempt.n,
            files: Object.keys(state.attempt.files),
            showHiddenInputs: state.showHiddenInputs,
            server,
            localNode: entry.node,
          }),
        );
      }
    }
    emit(labKey, state);
  }

  /** The server's answer to an attempt: kept on disk, then shown. One mapping for every way it arrives. */
  async function answer(
    labKey: string,
    attemptId: string,
    response: SubmitCodingResponse,
  ): Promise<void> {
    const { status, server } = answerToStatus(response);
    // A verdict already in is never taken back by a late "still checking".
    if (status === "checking") {
      const stored = (await deps.attempts.list(labKey)).find(
        (a) => a.attemptId === attemptId,
      )?.status;
      if (
        stored === "confirmed" ||
        stored === "different" ||
        stored === "not-checked"
      )
        return;
    }
    await deps.attempts.setStatus(labKey, attemptId, status, server);
    const entry = shown.get(labKey);
    if (entry?.state.attempt.attemptId === attemptId) {
      entry.state = { ...entry.state, status, server };
      present(labKey);
    } else deps.refreshStrip?.(labKey); // no run of this attempt in memory (after a reload)
    if (status === "checking") poll(labKey, attemptId);
  }

  /** Asks the server how an attempt did. A failed ask changes nothing: the next event or poll asks again. */
  async function refreshAttempt(
    labKey: string,
    attemptId: string,
  ): Promise<void> {
    const at = labKey.indexOf("|");
    let response: SubmitCodingResponse;
    try {
      response = await deps.api.get(
        labKey.slice(0, at),
        `/coding-assignments/${encodeURIComponent(labKey.slice(at + 1))}/attempts/${encodeURIComponent(attemptId)}`,
        submitCodingResponseSchema,
      );
    } catch {
      return;
    }
    await answer(labKey, attemptId, response);
  }

  const isChecking = async (labKey: string, attemptId: string) =>
    (await deps.attempts.list(labKey)).find((a) => a.attemptId === attemptId)
      ?.status === "checking";

  const polling = new Set<string>();
  /** Without the live stream, asks every 10 s for 2 min; the attempt stays `checking` after that. */
  function poll(labKey: string, attemptId: string): void {
    if (polling.has(attemptId)) return;
    polling.add(attemptId);
    let waited = 0;
    const tick = () => {
      waited += POLL_MS;
      void (async () => {
        if (!deps.streamLive?.()) await refreshAttempt(labKey, attemptId);
        if ((await isChecking(labKey, attemptId)) && waited < POLL_FOR_MS)
          timers.setTimeout(tick, POLL_MS);
        else polling.delete(attemptId);
      })().catch(() => void polling.delete(attemptId));
    };
    timers.setTimeout(tick, POLL_MS);
  }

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
      const attemptId = uuidv7();
      const attempt = await deps.attempts.add(
        labKey,
        files,
        report,
        suite.versionId,
        { attemptId, suiteHash: suite.suiteHash, status: "waiting" },
      );
      // Until the server has answered, the bar says so; present() replaces it.
      setBar(`$(sync~spin) Checking on ${name}`);
      say(
        ...formatChecklist({
          attempt: attempt.n,
          report,
          files: files.map((f) => f.path),
          showHiddenInputs: suite.settings.showHiddenInputs,
        }),
      );
      const localNode = await learnersNode(node);
      unsealed.set(attemptId, {
        labKey,
        site: lab.site,
        plain: {
          attemptId,
          assignmentId: lab.assignmentId,
          versionId: suite.versionId,
          suiteHash: suite.suiteHash,
          files,
          results: report.results.map(toSubmitted),
          durationMs: Math.min(600_000, Math.round(report.durationMs)),
          madeAt: attempt.at,
          nodeVersion: localNode,
        },
      });
      try {
        await flush();
      } catch {
        // Still unsent: the status below says it is waiting.
      }
      const stored = (await deps.attempts.list(labKey)).find(
        (a) => a.attemptId === attemptId,
      );
      const status = stored?.status ?? "waiting";
      shown.set(labKey, {
        lab,
        node: localNode,
        state: {
          phase: "finished",
          attempt,
          report,
          status,
          server: stored?.server,
          folder,
          entry: lab.entry,
          showHiddenInputs: suite.settings.showHiddenInputs,
        },
      });
      present(labKey, true);
      if (status === "checking") poll(labKey, attemptId);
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

  /** Attempts still checking from before (a reloaded window, a dropped stream): ask once, then keep asking. */
  async function reask(labKey: string): Promise<void> {
    for (const a of await deps.attempts.list(labKey))
      if (a.status === "checking" && a.attemptId) {
        await refreshAttempt(labKey, a.attemptId);
        if (await isChecking(labKey, a.attemptId)) poll(labKey, a.attemptId);
      }
  }

  return {
    run,
    flush,
    reask,
    /** Attempts still to be sent: sealed and queued, or waiting for a key. */
    async pending() {
      return unsealed.size + (await deps.outbox.pending());
    },
    /** The learner moved to this lab: the status bar keeps only its own result. */
    showStatusFor(labKey: string) {
      if (labKey === barLab && barShown) deps.statusBar.show();
      else deps.statusBar.hide?.();
      void reask(labKey).catch(() => {});
    },
    /** The server's answer to an attempt (from the outbox or a fetch). */
    answer,
    /** A `coding.checked` event: fetch that attempt if it is one of ours. */
    async checked(
      site: string,
      assignmentId: string,
      attemptId: string | null,
    ): Promise<void> {
      if (!attemptId) return;
      const labKey = `${site}|${assignmentId}`;
      if (
        (await deps.attempts.list(labKey)).some(
          (a) => a.attemptId === attemptId,
        )
      )
        await refreshAttempt(labKey, attemptId);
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
