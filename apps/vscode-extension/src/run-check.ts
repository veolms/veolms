import { createServer } from "node:net";
import { availableParallelism } from "node:os";
import { join } from "node:path";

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
import type { FinishedRun } from "./check-marks.ts";
import type { CheckTerminal } from "./check-terminal.ts";
import type { TerminalLab } from "./check-terminal.ts";
import { formatChecklist, verdictLines } from "./checklist.ts";
import { FLAVOUR } from "./flavour.ts";
import { isFor, type LabState } from "./lab-state.ts";
import type { RunStopped } from "./lab-run.ts";
import {
  loadSuite,
  pickKnown,
  refreshHints,
  type HintsAt,
  type LabSuite,
  type SuiteStore,
} from "./lab-suite.ts";
import type { LabSync } from "./lab-sync.ts";
import type { Outbox } from "./outbox.ts";
import { functionLine } from "./jump-target.ts";

export type RunState =
  | { phase: "idle" }
  | { phase: "running"; done: number; total: number }
  | {
      phase: "stopped";
      message: string;
      link?: { label: string; url: string };
    }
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
      /** The lab's own files (editable and read-only), relative. */
      files: string[];
      /** 1-based line of the entry function (function labs). */
      entryLine?: number;
      showHiddenInputs: boolean;
      /** The learner's `node -v`, when known. */
      localNode?: string;
      /** What the learner's program printed when it was started beside the checks. */
      printed?: string;
    };

/** The shape of vscode.Event, without importing vscode. */
export type StateEvent = (
  listener: (e: { labKey: string; state: RunState }) => void,
) => { dispose(): void };

type Finished = Extract<RunState, { phase: "finished" }>;

export interface RunCheckDeps {
  api: Pick<Api, "get" | "account">;
  /** The name learners see; defaults to the flavour's. */
  name?: string;
  /** An attempt's stored status changed with nothing in memory to show it: redraw the strip. */
  refreshStrip?(labKey: string): void;
  /** True while the live stream is open for this site: it tells of a verdict, so nobody polls. */
  streamLive?(site: string): boolean;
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
  /** A checklist is about to be written for this lab: its terminal links belong to it. */
  showing?(lab: TerminalLab): void;
  harness: string;
  nodePath(): Promise<string>;
  /** The lab a run is for comes into view. */
  reveal(entryFile: string): Promise<void>;
  saveFiles(folder: string): Promise<void>;
  /** Whether the site has newer code than this computer: asked beside the checks, and nothing is sent before the answer. */
  sync: Pick<LabSync, "pulls"> & {
    check(folder: string, account: string): ReturnType<LabSync["check"]>;
  };
  /** As they are on this computer: the site is not asked for newer ones. */
  readFiles(folder: string, lab: LabState): Promise<CodingFile[]>;
  statusBar: {
    text: string;
    show(): void;
    hide?(): void;
    dropPage?(): void;
  };
  /** Tells the course list how the lab did. */
  reportResult?(lab: LabState, passed: number, total: number): void;
  /** Takes back what the course list was told: the lab has no result to show. */
  clearResult?(lab: LabState): void;
  /** The checks have run: their results, for the Testing list. `some`: only the picked ones. */
  checked?(run: FinishedRun, some: boolean): void;
  /** How often this lab's code was changed so far, to know whether results are for the code as it is. */
  edits?(folder: string): number;
  /** Replaceable in tests. */
  runChecks?: typeof realRunChecks;
  freePort?(): Promise<number>;
  /** Just before a node lab's program starts: the learner's own server must not be running. */
  beforeProgram?(): void;
}

export const PROGRAM_MS = 1500;
/** How many checks may have their Node.js started early: one processor stays free for the check that runs. */
const AHEAD = Math.min(3, availableParallelism() - 1);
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

/** 1-based line of the function a lab checks; undefined for a lab that checks more than one. */
const entryLineOf = (suite: LabSuite, files: CodingFile[], entry: string) =>
  suite.kind === "function" && suite.entry.name
    ? functionLine(
        files.find((f) => f.path === entry)?.content ?? "",
        suite.entry.name,
      )
    : undefined;

export function freePort(): Promise<number> {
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

const failing = (n: number) =>
  `$(error) ${n} ${n === 1 ? "check" : "checks"} failing`;

export function createRunCheck(deps: RunCheckDeps) {
  const listeners = new Set<Parameters<StateEvent>[0]>();
  // Labs that say "Checking…" now, whichever run said it.
  const checking = new Set<string>();
  const emit = (labKey: string, state: RunState) => {
    if (state.phase === "running") checking.add(labKey);
    else checking.delete(labKey);
    listeners.forEach((l) => l({ labKey, state }));
  };
  // Labs showing why their run stopped: that too leaves with the account.
  const stops = new Set<string>();
  const stop = (labKey: string, message: string, link?: RunStopped["link"]) => {
    stops.add(labKey);
    emit(labKey, { phase: "stopped", message, ...(link && { link }) });
  };
  const check = deps.runChecks ?? realRunChecks;
  let current: AbortController | undefined;
  // The newest run of each lab, so an older run never ends a newer run's state.
  const owners = new Map<string, AbortController>();
  // The lab whose result the status bar shows.
  let barLab: string | undefined;
  // Ctrl+C in our terminal stops the run in progress.
  /** The whole run whose checks are still going; it is over before its result is sent. */
  let busy: AbortController | undefined;
  /** A run of picked checks only (see runSome). */
  let some: AbortController | undefined;
  const halt = () => {
    current?.abort();
    some?.abort();
  };
  deps.terminal.onInterrupt?.(halt);
  // Made but not yet sealed (no key yet): kept in memory only, never written unsealed.
  const unsealed = new Map<
    string,
    { labKey: string; site: string; author: string; plain: AttemptPlain }
  >();
  // Attempts a flush is sealing now: a second flush leaves them to the first.
  const sealing = new Set<string>();
  // Attempts a run has recorded but not yet put in `unsealed`.
  const making = new Set<string>();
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
  // Who was signed in to a site when its results were last made, so another account never sees them.
  const viewers = new Map<string, string | undefined>();
  const nodeVersions = new Map<string, string>();
  /** Asked once per session for each Node.js used; a failed `node -v` is not kept, so the next run asks again. */
  const learnersNode = async (node: string) => {
    const known = nodeVersions.get(node);
    if (known !== undefined) return known;
    try {
      const v = (
        await (deps.nodeVersion?.(node) ?? Promise.resolve(process.version))
      ).trim();
      nodeVersions.set(node, v);
      return v;
    } catch {
      return "";
    }
  };

  /** Whether `author` is the account signed in to the lab's site now: only then is a result for them shown. */
  const isCurrent = async (labKey: string, author?: string) =>
    author === undefined ||
    (await deps.api.account(labKey.slice(0, labKey.indexOf("|")))) === author;

  // Attempts on their way to the site now, and whether word of their verdict came meanwhile:
  // the send's own answer has it, so it is not fetched a second time.
  const sending = new Map<string, boolean>();

  /** Seals what has a key now and queues it, then sends what is due. */
  async function flush(): Promise<void> {
    const queued: Array<[string, string, string]> = [];
    let failed: unknown;
    for (const id of [...unsealed.keys()]) {
      // Read again, not from the list taken above: another flush may have queued it meanwhile.
      const u = unsealed.get(id);
      if (!u || sealing.has(id)) continue;
      sealing.add(id);
      try {
        const key = await deps.sealingKey(u.site);
        if (!key) continue;
        // Another window may have sent it meanwhile: the history says so once the answer is recorded.
        // A history that cannot be read is no reason to hold it back: it is sent as made.
        const stored = (
          await deps.attempts.list(u.labKey, u.author).catch(() => [])
        ).find((a) => a.attemptId === id);
        if (stored && stored.status !== "waiting") {
          unsealed.delete(id);
          // This window may still show the attempt as waiting: show what is stored, and wait for a verdict that is still to come.
          if (await isCurrent(u.labKey, u.author)) {
            show(u.labKey, stored);
            if (stored.status === "checking") poll(u.labKey, id, u.author);
          }
          continue;
        }
        try {
          await deps.outbox.add(
            u.labKey,
            u.site,
            u.plain.assignmentId,
            id,
            sealAttempt(u.plain, key),
            u.author,
          );
        } catch (error) {
          // Not queued (another window is queuing it, or the disk said no): it stays here for the next flush, the others go on, and the first failure is thrown at the end.
          failed ??= error;
          continue;
        }
        unsealed.delete(id);
        queued.push([u.labKey, id, u.author]);
      } finally {
        sealing.delete(id);
      }
    }
    const heard = new Set<string>();
    for (const [, id] of queued) sending.set(id, false);
    try {
      await deps.outbox.flush();
    } finally {
      for (const [, id] of queued) {
        if (sending.get(id)) heard.add(id);
        sending.delete(id);
      }
    }
    // Gone from the outbox: it was sent. Still there: nothing was delivered, so it waits.
    // The store refuses this if a verdict got in meanwhile.
    for (const [labKey, id, author] of queued)
      if (!(await deps.outbox.has(id))) {
        const stored = await deps.attempts.setStatus(
          labKey,
          id,
          "checking",
          undefined,
          author,
        );
        if (stored && (await isCurrent(labKey, author))) {
          show(labKey, stored);
          // The verdict may already have come by the stream while this was still waiting.
          if (unanswered.has(id)) poll(labKey, id);
        }
      }
    // Told of a verdict while sending, but the send's answer did not bring it: asked for now.
    for (const [labKey, id, author] of queued)
      if (heard.has(id) && (await isOpen(labKey, id, author)))
        await refreshAttempt(labKey, id, author);
    if (failed) throw failed;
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
              ? "$(pass-filled) Passed"
              : undefined,
      );
      if (entry.printed !== status) {
        entry.printed = status;
        deps.showing?.({
          folder: state.folder,
          files: Object.keys(state.attempt.files),
        });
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

  /** What is stored of an attempt, shown: by the run in memory when it is that attempt's, else by the strip. */
  /** True when it redrew the strip itself (no run of this attempt in memory). */
  function show(labKey: string, stored: Attempt): boolean {
    if (stored.status !== "waiting" && stored.status !== "checking")
      unanswered.delete(stored.attemptId!);
    const entry = shown.get(labKey);
    if (entry?.state.attempt.attemptId === stored.attemptId) {
      entry.state = {
        ...entry.state,
        status: stored.status,
        server: stored.server,
      };
      present(labKey);
      return false;
    }
    deps.refreshStrip?.(labKey); // no run of this attempt in memory (after a reload)
    return true;
  }

  // One at a time per lab: two arrivals of one answer fetch the hints once.
  const hinting = new Map<string, Promise<void>>();
  /** Not waited for: the verdict shows first, and the strip redraws when the texts arrive. */
  function fetchHints(labKey: string, state: HintsAt, author?: string): void {
    const at = labKey.indexOf("|");
    const next = (hinting.get(labKey) ?? Promise.resolve()).then(async () => {
      const saved = await refreshHints(
        { api: deps.api, store: deps.suites },
        labKey.slice(0, at),
        labKey.slice(at + 1),
        state,
        author,
      );
      if (saved) deps.refreshStrip?.(labKey);
    });
    hinting.set(labKey, next);
  }

  /** The server's answer to an attempt: kept on disk, then shown from what the store kept. One mapping for every way it arrives. */
  async function answer(
    labKey: string,
    attemptId: string,
    response: SubmitCodingResponse,
    /** The account the attempt belongs to; left out: whoever is signed in. */
    author?: string,
  ): Promise<boolean> {
    const tests = (await deps.suites.read(labKey).catch(() => undefined))
      ?.tests;
    const { status, server, state } = answerToStatus(response, tests);
    // A verdict already in is never taken back by a late "still checking": the store decides.
    const stored = await deps.attempts.setStatus(
      labKey,
      attemptId,
      status,
      server,
      author,
    );
    // Kept under the attempt's author, never whoever is signed in by the time this runs.
    if (state) {
      // Every caller names the author; with none, whose counts these are is unknown, so none are kept.
      if (author)
        await deps.suites
          .writeState(author, labKey, pickKnown(state))
          .catch(() => {});
    }
    // False: no record of that attempt (e.g. it was dropped), so nothing took the answer.
    if (!stored) {
      if (state && (await isCurrent(labKey, author))) {
        deps.refreshStrip?.(labKey);
        fetchHints(labKey, state, author);
      }
      return false;
    }
    // Kept for its author; the screen and the asking are for whoever is signed in now.
    if (!(await isCurrent(labKey, author))) return true;
    // The hints and the answer button follow the counts, so the strip redraws.
    if (!show(labKey, stored) && state) deps.refreshStrip?.(labKey);
    if (state) fetchHints(labKey, state, author);
    if (stored.status === "checking") poll(labKey, attemptId);
    return true;
  }

  const isChecking = async (
    labKey: string,
    attemptId: string,
    owner?: string,
  ) =>
    (await deps.attempts.list(labKey, owner)).find(
      (a) => a.attemptId === attemptId,
    )?.status === "checking";

  /** Whether the site's verdict on this attempt is still to come. */
  const isOpen = async (labKey: string, attemptId: string, owner?: string) =>
    (await deps.attempts.list(labKey, owner)).some(
      (a) =>
        a.attemptId === attemptId &&
        (a.status === "waiting" || a.status === "checking"),
    );

  // Attempts whose last ask failed: a live stream does not excuse them from being asked again.
  const unanswered = new Set<string>();
  /** Asks the server how an attempt did. A failed ask changes nothing, and the attempt is asked about again by polling. */
  async function refreshAttempt(
    labKey: string,
    attemptId: string,
    /** The account the attempt belongs to; left out: whoever is signed in. A request for another account's attempt is refused by the API, not sent as the next learner. */
    owner?: string,
  ): Promise<void> {
    const at = labKey.indexOf("|");
    const site = labKey.slice(0, at);
    // Asked for with this account's token and filed under it, whoever signs in meanwhile.
    const who = owner ?? (await deps.api.account(site));
    let response: SubmitCodingResponse;
    try {
      response = await deps.api.get(
        site,
        `/coding-assignments/${encodeURIComponent(labKey.slice(at + 1))}/attempts/${encodeURIComponent(attemptId)}`,
        submitCodingResponseSchema,
        who,
      );
    } catch {
      // Remembered while the attempt is waiting or checking (the verdict can come by the stream
      // before the send's own answer); poll() forgets it when it stops.
      const status = (await deps.attempts.list(labKey, owner)).find(
        (a) => a.attemptId === attemptId,
      )?.status;
      if (status === "checking") {
        unanswered.add(attemptId);
        poll(labKey, attemptId, owner);
      } else if (status === "waiting") unanswered.add(attemptId);
      else unanswered.delete(attemptId);
      return;
    }
    unanswered.delete(attemptId);
    await answer(labKey, attemptId, response, who);
  }

  const polling = new Set<string>();
  /** Asks every 10 s for 2 min (not while a live stream of the site covers it); the attempt stays `checking` after that. */
  function poll(labKey: string, attemptId: string, owner?: string): void {
    if (polling.has(attemptId)) return;
    polling.add(attemptId);
    let waited = 0;
    const done = () => {
      polling.delete(attemptId);
      unanswered.delete(attemptId);
    };
    const tick = () => {
      waited += POLL_MS;
      void (async () => {
        if (
          !deps.streamLive?.(labKey.slice(0, labKey.indexOf("|"))) ||
          unanswered.has(attemptId)
        )
          await refreshAttempt(labKey, attemptId, owner);
        if (
          (await isChecking(labKey, attemptId, owner)) &&
          waited < POLL_FOR_MS
        )
          timers.setTimeout(tick, POLL_MS);
        else done();
      })().catch(done);
    };
    timers.setTimeout(tick, POLL_MS);
  }

  /**
   * The Testing list's play button on one check: that check only. It is no try: nothing is
   * kept, sent or counted, and the lab page keeps the last whole run.
   */
  async function runSome(
    lab: LabState,
    folder: string,
    ids: string[],
  ): Promise<void> {
    const labKey = `${lab.site}|${lab.assignmentId}`;
    // A whole run of this lab is under way: that is where it shows.
    if (busy && !busy.signal.aborted && owners.get(labKey) === busy)
      return deps.terminal.show();
    busy?.abort();
    some?.abort();
    const mine = (some = new AbortController());
    const halt = (...lines: string[]) => {
      if (mine.signal.aborted) return;
      deps.terminal.clear();
      deps.terminal.write(lines);
      deps.terminal.show();
    };
    try {
      const author = await deps.api.account(lab.site);
      await deps.saveFiles(folder);
      let suite;
      try {
        // The saved checks: a press on one check answers at once, without the site.
        suite =
          (await deps.suites.read(labKey)) ??
          (await loadSuite(
            { api: deps.api, store: deps.suites },
            lab.site,
            lab.assignmentId,
          ));
      } catch (error) {
        return halt((error as Error).message);
      }
      const picked = <T extends { id: string }>(all: T[]) =>
        all.filter((t) => ids.includes(t.id));
      const tests =
        suite.tests.format === "cases"
          ? { ...suite.tests, cases: picked(suite.tests.cases) }
          : { ...suite.tests, tests: picked(suite.tests.tests) };
      if (!("cases" in tests ? tests.cases : tests.tests).length)
        return halt(
          "The checks of this lab have changed. Press Run to see the new ones.",
        );
      const edits = deps.edits?.(folder);
      const files = await deps.readFiles(folder, lab);
      let node;
      try {
        node = await deps.nodePath();
      } catch (error) {
        const { message, link } = error as RunStopped;
        return halt(message, ...(link ? [`${link.label}: ${link.url}`] : []));
      }
      if (mine.signal.aborted) return;
      if (suite.kind === "node") deps.beforeProgram?.();
      const report = await check(
        {
          kind: suite.kind,
          files: [...files, ...suite.readOnlyFiles, ...suite.supportFiles],
          entry: suite.entry,
          tests,
        },
        { node, harness: deps.harness, signal: mine.signal },
      );
      // Another learner signed in meanwhile: these are not theirs.
      if ((await deps.api.account(lab.site)) !== author) return;
      if (mine.signal.aborted) return;
      const listed = [...files, ...suite.readOnlyFiles].map((f) => f.path);
      const entryLine = entryLineOf(suite, files, lab.entry);
      const { showHiddenInputs } = suite.settings;
      // The bar speaks of the last whole run: "Passed" beside a check that fails now would be wrong.
      if (!owners.size) setBar(undefined);
      deps.terminal.begin?.(folder);
      deps.terminal.clear();
      // VS Code's own Test Results tab opens with the results; without any, the reason is here.
      if (!report.results.length) deps.terminal.show();
      deps.showing?.({ folder, files: listed });
      deps.terminal.write([
        ...(report.error && !report.results.length
          ? [report.error]
          : formatChecklist({
              report,
              files: listed,
              showHiddenInputs,
              jump: { entry: lab.entry, entryLine },
            })),
        "Only what you picked was checked. Press Run to check the whole lab.",
      ]);
      deps.checked?.(
        {
          folder,
          entry: lab.entry,
          files: listed,
          entryLine,
          showHiddenInputs,
          results: report.results,
          edits,
        },
        true,
      );
    } finally {
      if (some === mine) some = undefined;
    }
  }

  /**
   * What ran is only sent when it is the learner's newest code. "again": newer code came from the
   * site meanwhile and is here now. "blocked": the site's code differs and the learner was asked.
   * "error": the files here could not be compared.
   */
  async function run(
    lab: LabState,
    folder: string,
  ): Promise<"again" | "blocked" | "error" | undefined> {
    current?.abort();
    some?.abort();
    const mine = (busy = current = new AbortController());
    const { signal } = mine;
    const labKey = `${lab.site}|${lab.assignmentId}`;
    owners.set(labKey, mine);
    let finished = false;
    let keepBar = false; // the bar already says how this run ended
    const say = (...lines: string[]) => deps.terminal.write(lines);
    const madeId = uuidv7();
    let sent: Promise<void> | undefined;
    try {
      // Who made it, fixed now: every write below goes to this account's log, and it is
      // only ever sent with this account's token, whoever signs in while the run goes on.
      const author = await deps.api.account(lab.site);
      // Another account's folder is never run: its code would count as this one's attempt.
      if (!isFor(lab, author)) return;
      // The run's own baseline, so a sign-in during the site's first run is noticed too.
      if (viewers.has(lab.site) && viewers.get(lab.site) !== author)
        forget(lab.site, author, labKey); // an earlier account's results are still on show
      viewers.set(lab.site, author);
      // The one way this run touches the screen (strip, bar, terminal): only while the account
      // that made it is signed in and it still owns the lab. Looked up first, then checked and
      // updated with no await between, so nothing can take the lab in the gap.
      const display = async (update: () => void): Promise<boolean> => {
        const now = await deps.api.account(lab.site);
        if (now !== author || owners.get(labKey) !== mine) return false;
        update();
        return true;
      };
      // Not waited for, and a lab that cannot be brought into view is still checked.
      void deps.reveal(join(folder, lab.entry)).catch(() => {});
      // Said before anything is saved or fetched, so the press shows at once.
      await display(() => {
        deps.statusBar.text = "Checking…";
        deps.statusBar.show();
        barLab = labKey;
        emit(labKey, { phase: "running", done: 0, total: 0 });
      });
      if (signal.aborted) return;
      await deps.saveFiles(folder);
      if (signal.aborted) return;
      const compared = author
        ? deps.sync.check(folder, author).catch(() => "error" as const)
        : undefined;
      // Stop does not wait for a slow site.
      const halted = new Promise<never>((_, no) =>
        signal.addEventListener("abort", () => no(new Error("Stopped"))),
      );
      let suite;
      try {
        suite = await Promise.race([
          (async () => {
            // The checks were brought here when the lab was opened: nothing is fetched to start.
            // Not so for a copy from a quick check: its hints may be back by now.
            const saved = await deps.suites.read(labKey);
            return saved?.versionId === lab.versionId && !saved.quickCheck
              ? saved
              : loadSuite(
                  { api: deps.api, store: deps.suites },
                  lab.site,
                  lab.assignmentId,
                );
          })(),
          halted,
        ]);
      } catch (error) {
        if (signal.aborted) return;
        const { message } = error as Error;
        await display(() => {
          deps.terminal.clear();
          say(message);
          stop(labKey, message);
        });
        return;
      }
      const edits = deps.edits?.(folder);
      const pulls = deps.sync.pulls(folder);
      const files = await Promise.race([
        deps.readFiles(folder, lab),
        halted.catch(() => []),
      ]);
      if (signal.aborted) return;
      let node;
      try {
        node = await deps.nodePath();
      } catch (error) {
        if (signal.aborted) return;
        const { message, link } = error as RunStopped;
        await display(() => {
          deps.terminal.clear();
          say(message);
          stop(labKey, message, link);
        });
        return;
      }
      if (signal.aborted) return;
      const total =
        suite.tests.format === "cases"
          ? suite.tests.cases.length
          : suite.tests.tests.length;
      // A run that lost the screen meanwhile still runs and is saved, but starts no display.
      await display(() => {
        deps.terminal.begin?.(folder);
        deps.terminal.clear();
      });
      if (signal.aborted) return;
      // Beside the checks, not before them: they use a copy of the files and a port of their own.
      let program = Promise.resolve("");
      if (suite.kind === "node") {
        deps.beforeProgram?.();
        const port = await (deps.freePort ?? freePort)();
        if (signal.aborted) return;
        program = deps.terminal.runProgram({
          node,
          folder,
          entry: lab.entry,
          port,
          waitMs: PROGRAM_MS,
          signal,
        });
        program.catch(() => {}); // it is awaited below, where a failure is told
      }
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
          ahead: AHEAD,
          onResult: () => {
            done++;
            if (owners.get(labKey) !== mine) return; // revoked: another account is signed in
            deps.statusBar.text = `Checking… ${done} of ${total}`;
            emit(labKey, { phase: "running", done, total });
          },
        },
      );
      if (busy === mine) busy = undefined;
      // A newer run took over: this one leaves no attempt and no text.
      if (signal.aborted) return;
      if (report.error && report.results.length === 0) {
        await program;
        await display(() => {
          deps.statusBar.text = "$(error) Could not run the checks";
          keepBar = true;
          say(report.error!);
          stop(labKey, report.error!);
          finished = true; // the reason stays: it is not replaced by "idle"
        });
        return;
      }
      const attemptId = madeId;
      // Not yet in `unsealed`: a rebuild after a reload must not mistake it for a lost one.
      making.add(attemptId);
      const attempt = await deps.attempts.add(
        labKey,
        files,
        report,
        suite.versionId,
        { attemptId, suiteHash: suite.suiteHash, status: "waiting" },
        author ?? null,
      );
      // A newer run took over while this one was being recorded: the attempt stays in the
      // history and is still sent, but the bar and the terminal are the newer run's.
      const listed = [...files, ...suite.readOnlyFiles].map((f) => f.path);
      const entryLine = entryLineOf(suite, files, lab.entry);
      const localNode = await learnersNode(node);
      const state: Finished = {
        phase: "finished",
        attempt,
        report,
        status: "checking",
        folder,
        entry: lab.entry,
        files: listed,
        entryLine,
        showHiddenInputs: suite.settings.showHiddenInputs,
        localNode,
      };
      if (current === mine)
        await display(() => {
          // The results are here: the panel does not wait for the site's word on them.
          if (author) emit(labKey, state);
          // Until the server has answered, the bar says so; present() replaces it.
          setBar(`$(sync~spin) Checking on ${name}`);
          deps.showing?.({ folder, files: listed });
          // Now, not when the site has answered: the Testing list has no wait of its own.
          deps.checked?.(
            {
              folder,
              entry: lab.entry,
              files: listed,
              entryLine,
              showHiddenInputs: suite.settings.showHiddenInputs,
              results: report.results,
              edits,
            },
            false,
          );
        });
      let held: "again" | "blocked" | "error" | undefined;
      const verdict = async (): Promise<
        Pick<Finished, "status" | "server">
      > => {
        const stored = (await deps.attempts.list(labKey, author ?? null)).find(
          (a) => a.attemptId === attemptId,
        );
        return { status: stored?.status ?? "waiting", server: stored?.server };
      };
      // shortcut: a window reloaded before the site has answered here rebuilds this try and sends it uncompared; store it as held first if that is ever seen.
      sent = (async () => {
        const online = await compared;
        if (deps.sync.pulls(folder) !== pulls) held = "again";
        else if (online === "blocked" || online === "error") held = online;
        if (author && !held)
          unsealed.set(attemptId, {
            labKey,
            site: lab.site,
            author,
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
        // Never sent: not the newest code, or nobody was signed in to make it.
        else
          await deps.attempts.setStatus(
            labKey,
            attemptId,
            "not-checked",
            undefined,
            author ?? null,
          );
        making.delete(attemptId);
        // Still unsent after a failure: the status says it is waiting.
        await flush().catch(() => {});
        // The site has answered: the panel does not wait for the learner's program to end.
        if (suite.kind === "node") {
          const now = await verdict();
          await display(() => emit(labKey, { ...state, ...now }));
        }
      })();
      sent.catch(() => {}); // it is awaited below
      // What the program printed stands above the list, so the list waits for it; the sending does not.
      const printed = await program;
      if (current === mine)
        await display(() =>
          say(
            ...formatChecklist({
              attempt: attempt.n,
              report,
              files: listed,
              showHiddenInputs: suite.settings.showHiddenInputs,
              jump: { entry: lab.entry, entryLine },
            }),
            ...(author
              ? []
              : [`Sign in to ${name} to have this checked there.`]),
          ),
        );
      await sent;
      // Read now: the site's verdict may have come while the program was still running.
      const { status, server } = await verdict();
      if (status === "checking") poll(labKey, attemptId);
      // A newer run of this lab has the screen now, or the account changed: this result is in the history only.
      await display(() => {
        shown.set(labKey, {
          lab,
          node: localNode,
          state: {
            ...state,
            status,
            server,
            ...(printed && { printed }),
          },
        });
        present(labKey, true);
        finished = true;
      });
      return signal.aborted ? undefined : held;
    } finally {
      // On its way still (the program failed to start): it is kept from being taken for a lost one.
      if (sent) void sent.finally(() => making.delete(madeId)).catch(() => {});
      else making.delete(madeId);
      if (busy === mine) busy = undefined;
      const newest = current === mine;
      if (newest) current = undefined;
      if (owners.get(labKey) === mine) {
        owners.delete(labKey);
        // No way out leaves the lab stuck on "Checking…": back to its last result, if it has one.
        if (checking.has(labKey))
          emit(labKey, shown.get(labKey)?.state ?? { phase: "idle" });
      }
      // A run that ended with no result must not leave another lab's result on show.
      if (newest && !finished && !keepBar) {
        deps.statusBar.hide?.();
        deps.statusBar.dropPage?.();
        barLab = undefined;
      }
    }
  }

  /** Another account is signed in to the site (or none): the old account's results leave the screen. They stay in its own history. */
  async function accountChanged(site: string): Promise<void> {
    const now = await deps.api.account(site);
    if (!viewers.has(site) || viewers.get(site) === now) return;
    forget(site, now);
  }

  /** `keep`: a run that is just starting under the new account. */
  function forget(site: string, now: string | undefined, keep?: string): void {
    viewers.set(site, now);
    const mine = (labKey: string) => labKey.startsWith(`${site}|`);
    // A run in progress is not stopped (its attempt is still its author's) but it loses the screen.
    for (const labKey of [...owners.keys()])
      if (mine(labKey) && labKey !== keep) {
        owners.delete(labKey);
        emit(labKey, { phase: "idle" });
      }
    for (const labKey of [...stops])
      if (mine(labKey)) {
        stops.delete(labKey);
        emit(labKey, { phase: "idle" });
      }
    for (const [labKey, entry] of [...shown])
      if (mine(labKey)) {
        shown.delete(labKey);
        // The course list must not count it as started for the new account.
        deps.clearResult?.(entry.lab);
        emit(labKey, { phase: "idle" });
      }
    if (barLab && mine(barLab)) {
      setBar(undefined);
      barLab = undefined;
    }
  }

  /** Waiting attempts of `author` in a lab that no run in this window is holding: no sealed copy is on its way. */
  async function waitingLost(labKey: string, author: string) {
    return (await deps.attempts.list(labKey, author)).filter(
      (a) =>
        a.attemptId &&
        a.status === "waiting" &&
        !unsealed.has(a.attemptId) &&
        !making.has(a.attemptId) &&
        !sealing.has(a.attemptId),
    );
  }

  /**
   * The labs where the account signed in to their site has an attempt still waiting or
   * checking, from the store's index: found without the lab folder being open, and never
   * another account's.
   */
  async function ownWaitingLabs() {
    const own = new Map<string, string>();
    for (const { labKey, account } of await deps.attempts.waiting())
      if (
        (await deps.api.account(labKey.slice(0, labKey.indexOf("|")))) ===
        account
      )
        own.set(labKey, account);
    return [...own].map(([labKey, author]) => ({ labKey, author }));
  }

  /**
   * `work` for every lab the index names. One lab that fails (an unreadable log) never
   * stops the labs after it; the first failure is thrown once all were tried, for the caller to log.
   */
  async function forEachOwnLab(
    work: (labKey: string, author: string) => Promise<void>,
    /** Gets each lab key once its work succeeded; a lab in it is skipped. */
    done = new Set<string>(),
  ): Promise<void> {
    let failed: unknown;
    for (const { labKey, author } of await ownWaitingLabs())
      try {
        if (done.has(labKey)) continue;
        await work(labKey, author);
        done.add(labKey);
      } catch (error) {
        failed ??= error;
      }
    if (failed) throw failed;
  }

  /** `rebuild` for every lab the index names, so nothing waits for its folder to be opened. */
  const rebuildAll = () => forEachOwnLab((labKey) => rebuild(labKey));

  /** `reask` for every lab the index names: an accepted attempt whose verdict was missed is found without its folder. */
  const reaskAll = (done?: Set<string>) =>
    forEachOwnLab((labKey, author) => reask(labKey, author), done);

  /**
   * After a reload: attempts of the signed-in account that are still waiting but have no
   * sealed copy anywhere (the site could not be reached and had no key when they were made)
   * are rebuilt from the history, so they are sent once the site is back.
   * shortcut: the run's time and the learner's `node -v` were not kept, so they go as 0 and "".
   */
  async function rebuild(labKey: string): Promise<void> {
    const site = labKey.slice(0, labKey.indexOf("|"));
    const assignmentId = labKey.slice(labKey.indexOf("|") + 1);
    const author = await deps.api.account(site);
    if (!author) return;
    for (const a of await waitingLost(labKey, author)) {
      const id = a.attemptId!;
      // Claimed for the whole rebuild, so two recoveries never both queue it.
      making.add(id);
      try {
        if (await deps.outbox.has(id)) continue;
        // A record whose files are gone cannot be sent; it stays as it is.
        const files = await deps.attempts
          .files(labKey, a.n, author)
          .catch(() => []);
        if (files.length === 0) continue;
        const nodeVersion = await deps
          .nodePath()
          .then(learnersNode, () => "")
          .catch(() => "");
        // Slow steps are over: it may have been answered, queued or sent meanwhile.
        const now = (await deps.attempts.list(labKey, author)).find(
          (x) => x.attemptId === id,
        );
        if (now?.status !== "waiting" || unsealed.has(id)) continue;
        if (await deps.outbox.has(id)) continue;
        unsealed.set(id, {
          labKey,
          site,
          author,
          plain: {
            attemptId: id,
            assignmentId,
            versionId: a.versionId,
            suiteHash: a.suiteHash,
            files,
            results: a.results.map(toSubmitted),
            durationMs: 0,
            madeAt: a.at,
            nodeVersion,
          },
        });
      } finally {
        making.delete(id);
      }
    }
  }

  /** Attempts still checking from before (a reloaded window, a dropped stream): ask once, then keep asking. */
  async function reask(labKey: string, owner?: string): Promise<void> {
    for (const a of await deps.attempts.list(labKey, owner))
      if (a.status === "checking" && a.attemptId) {
        await refreshAttempt(labKey, a.attemptId, owner);
        if (await isChecking(labKey, a.attemptId, owner))
          poll(labKey, a.attemptId, owner);
      }
  }

  return {
    run,
    runSome,
    /** Stops what is being checked now. */
    halt,
    flush,
    rebuild,
    rebuildAll,
    reask,
    reaskAll,
    accountChanged,
    /** Attempts still to be sent: sealed and queued, or waiting for a key (also ones a reload lost the unsealed copy of). */
    async pending() {
      let lost = 0;
      // A lab whose log cannot be read adds nothing here, and must not stop the timed retry of the rest.
      for (const { labKey, author } of await ownWaitingLabs())
        for (const a of await waitingLost(labKey, author).catch(() => []))
          if (!(await deps.outbox.has(a.attemptId!))) lost++;
      return unsealed.size + (await deps.outbox.pending()) + lost;
    },
    /** The learner moved to this lab: the status bar keeps only its own result. */
    showStatusFor(labKey: string) {
      if (labKey === barLab && barShown) deps.statusBar.show();
      else deps.statusBar.hide?.();
      void accountChanged(labKey.slice(0, labKey.indexOf("|"))).catch(() => {});
      void reask(labKey).catch(() => {});
    },
    /** The server's answer to an attempt (from the outbox or a fetch). */
    answer,
    /** An attempt's status changed outside a run (the server refused it): kept, then shown. */
    async setStatus(
      labKey: string,
      attemptId: string,
      status: AttemptStatus,
      /** The account the attempt belongs to; left out: whoever is signed in. */
      author?: string,
    ): Promise<boolean> {
      const stored = await deps.attempts.setStatus(
        labKey,
        attemptId,
        status,
        undefined,
        author,
      );
      if (stored && (await isCurrent(labKey, author))) show(labKey, stored);
      return stored !== undefined;
    },
    /** The lab's stored attempts changed behind our back (the server's history was merged): show what the newest run's attempt says now. */
    async resync(labKey: string): Promise<void> {
      const id = shown.get(labKey)?.state.attempt.attemptId;
      const stored = (await deps.attempts.list(labKey)).find(
        (a) => a.attemptId === id,
      );
      if (stored) show(labKey, stored);
      if (stored?.status === "checking") poll(labKey, stored.attemptId!);
    },
    /** A `coding.checked` event: fetch that attempt if it is one of ours. */
    async checked(
      site: string,
      assignmentId: string,
      attemptId: string | null,
    ): Promise<void> {
      if (!attemptId) return;
      const labKey = `${site}|${assignmentId}`;
      if (sending.has(attemptId)) return void sending.set(attemptId, true);
      if (await isOpen(labKey, attemptId))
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
