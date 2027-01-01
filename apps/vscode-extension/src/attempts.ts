import { randomUUID } from "node:crypto";
import {
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import type { CheckReport, CheckResult } from "@veolms/code-checker";
import type {
  CodingFile,
  CodingLearnerState,
  CodingSubmissionSummary,
  CodingTests,
  SubmitCodingResponse,
} from "@veolms/contracts";

import { writeAtomic } from "./lab-suite.ts";
import { readIfExists, sha256 } from "./local-fs.ts";

export const MAX_ATTEMPTS = 500;

/** `local`: never to be sent (a restored copy). */
export type AttemptStatus =
  "waiting" | "checking" | "confirmed" | "different" | "not-checked" | "local";

export interface ServerResult {
  passed: number;
  total: number;
  results: CheckResult[];
  nodeVersion: string | null;
  /** True only when the server ran the checks itself; missing (older records) counts as false. */
  rerun?: boolean;
}

/** The server's `rerun`: read loosely, so an answer without it means "did not run". */
const rerunOf = (x: object) => (x as { rerun?: unknown }).rerun === true;

export interface Attempt {
  n: number;
  at: string;
  versionId: string;
  /** path -> sha256 of the text (the text lives in blobs/<sha256>). */
  files: Record<string, string>;
  passed: number;
  total: number;
  results: CheckResult[];
  status: AttemptStatus;
  /** Null for restored attempts and old records. */
  attemptId: string | null;
  suiteHash: string;
  /** What the server found, once it has checked. */
  server?: ServerResult;
}

/**
 * The server names a test by its id only. Name and hidden come from the lab's own
 * suite; a test the suite does not know is labelled by its id and treated as
 * hidden, so none of its details show: not even a message is kept for it.
 */
export function serverResults(
  results: Array<{
    id: string;
    passed: boolean;
    ms?: number;
    message?: string;
  }>,
  tests?: CodingTests,
): CheckResult[] {
  const known = new Map<string, { name: string; hidden: boolean }>();
  if (tests?.format === "cases")
    for (const t of tests.cases) known.set(t.id, t);
  else if (tests) for (const t of tests.tests) known.set(t.id, t);
  return results.map((r) => {
    const test = known.get(r.id);
    return {
      id: r.id,
      name: test?.name ?? r.id,
      hidden: test?.hidden ?? true,
      passed: r.passed,
      ms: r.ms ?? 0,
      ...(test && r.message !== undefined && { message: r.message }),
    };
  });
}

/** What the server's answer means for the attempt; `tests` is the lab's suite. */
export function answerToStatus(
  response: SubmitCodingResponse,
  tests?: CodingTests,
): {
  status: AttemptStatus;
  server?: ServerResult;
  state?: CodingLearnerState;
} {
  const { check } = response;
  const state = response.state ? { state: response.state } : {};
  if (check.status === "checking") return { status: "checking", ...state };
  if (check.status === "error") return { status: "not-checked", ...state };
  return {
    ...state,
    status: check.agreed ? "confirmed" : "different",
    server: {
      passed: response.passedCount,
      total: response.totalCount,
      results: serverResults(check.results, tests),
      nodeVersion: check.serverNodeVersion,
      ...(rerunOf(response) && { rerun: true }),
    },
  };
}

const stage = (s: AttemptStatus) =>
  s === "waiting" ? 0 : s === "checking" ? 1 : s === "not-checked" ? 2 : 3;
/**
 * An attempt goes waiting, checking, then a verdict; a late write never moves it back.
 * `not-checked` (refused, or the server could not run it) is below a real verdict: a
 * refusal that arrives after the verdict cannot take it back, but a later fetch can still
 * find the verdict after a refusal.
 */
export const mayMove = (from: AttemptStatus, to: AttemptStatus) =>
  stage(to) >= stage(from);
/** The attempt has its answer: nothing is waiting for it any more. */
const answered = (s: AttemptStatus) => stage(s) >= 2;

/** Records from before the outbox: `sent` and `passedOnServer` become a status. */
function migrate(raw: Attempt & { sent?: string; passedOnServer?: boolean }) {
  const { sent, passedOnServer, ...attempt } = raw;
  if (!attempt.status) {
    const localPass = attempt.total > 0 && attempt.passed === attempt.total;
    attempt.status =
      sent !== "sent"
        ? "not-checked"
        : passedOnServer === false && localPass
          ? "different"
          : "confirmed";
  }
  attempt.attemptId ??= null;
  attempt.suiteHash ??= "";
  return attempt as Attempt;
}

/**
 * Whose log a call is about. Left out: whoever is signed in when the call reaches the
 * disk. A caller that does awaited work first names it up front (`who`), so a sign-in
 * switch in between never moves its write into another account's log. `null`: nobody
 * (the shared log).
 */
export type Account = string | null;

/** An attempt still waiting for the server (to be sent, or to be checked), and whose it is. */
export interface WaitingLab {
  labKey: string;
  account: string;
  attemptId: string;
}

export interface Attempts {
  /**
   * Every attempt still waiting or checking, from a small marker kept on disk for each,
   * so a window finds them at start-up without the lab folder being opened. Whose they
   * are is `account`: a caller acts only on what belongs to the account signed in.
   */
  waiting(): Promise<WaitingLab[]>;
  /** The account signed in to the lab's site now, to be passed back to later calls. */
  who(labKey: string): Promise<Account>;
  /** Newest first. */
  list(labKey: string, account?: Account): Promise<Attempt[]>;
  add(
    labKey: string,
    files: CodingFile[],
    report: CheckReport,
    versionId: string,
    /** Without it the attempt is `local`: never sent. */
    meta?: {
      attemptId: string | null;
      suiteHash: string;
      status: AttemptStatus;
    },
    account?: Account,
  ): Promise<Attempt>;
  files(labKey: string, n: number, account?: Account): Promise<CodingFile[]>;
  /**
   * Waiting and checking only move forward: a verdict is never taken back by a late
   * pending write. Returns the attempt as stored, which may not be what was asked for.
   */
  setStatus(
    labKey: string,
    attemptId: string,
    status: AttemptStatus,
    server?: ServerResult,
    account?: Account,
  ): Promise<Attempt | undefined>;
  /** The learner's attempts as the server has them; true when the log changed. */
  mergeServer(
    labKey: string,
    rows: CodingSubmissionSummary[],
    /** The lab's suite: names the tests and says which are hidden. */
    tests?: CodingTests,
    account?: Account,
  ): Promise<boolean>;
}

/**
 * Past the cap, the oldest failed attempts go first; passed ones stay, and so does one
 * the server has not answered yet (its answer needs a record to land in).
 * shortcut: blobs of dropped attempts stay on disk, sweep them if storage grows.
 */
function prune(log: Attempt[]) {
  for (let i = 0; log.length > MAX_ATTEMPTS && i < log.length;) {
    const a = log[i]!;
    const unanswered = a.status === "waiting" || a.status === "checking";
    if (!unanswered && (a.passed < a.total || a.total === 0)) log.splice(i, 1);
    else i++;
  }
}

/**
 * A blob is named by its text's hash, so an existing one is already right. Two
 * writers racing to the same name (Windows refuses the second rename) both end with the file there.
 */
async function writeBlob(root: string, hash: string, text: string) {
  const target = join(root, "blobs", hash);
  if (
    await stat(target).then(
      () => true,
      () => false,
    )
  )
    return;
  try {
    await writeAtomic(target, text);
  } catch (error) {
    if (
      !(await stat(target).then(
        () => true,
        () => false,
      ))
    )
      throw error;
  }
}

const MARKER_SAFE = /^[\w-]{1,100}$/;
/** A marker whose attempt is not in the log is only an add in progress for this long. */
const ORPHAN_MARKER_MS = 3_600_000;

type Event =
  | { k: "add"; id: string; attempt: Omit<Attempt, "n"> }
  | {
      k: "status";
      attemptId: string;
      status: AttemptStatus;
      server?: ServerResult;
    };

/** One JSON event per line; a blank, torn or unreadable line is skipped, and costs only itself. */
function parseEvents(text: string): Event[] {
  const events: Event[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (
        (e?.k === "add" &&
          typeof e.id === "string" &&
          typeof e.attempt?.status === "string") ||
        (e?.k === "status" &&
          typeof e.attemptId === "string" &&
          typeof e.status === "string")
      )
        events.push(e);
    } catch {
      // a line torn by a crash
    }
  }
  return events;
}

/**
 * The history: `base` (the old log.json), then the events in file order. Every window
 * folds the same file the same way, so numbers and statuses agree between windows.
 * An attempt is added once per attemptId; a status only moves forward (`mayMove`), so
 * two windows' status lines may land in any order.
 * shortcut: log.jsonl is never compacted (a line per change); rewrite it when it grows past a few thousand lines.
 */
function fold(base: Attempt[], events: Event[]) {
  const log = [...base];
  const byId = new Map<string, Attempt>();
  for (const a of log) if (a.attemptId) byId.set(a.attemptId, a);
  /** Each add event's attempt, even one pruned since: what `add` returns. */
  const made = new Map<string, Attempt>();
  let n = base.at(-1)?.n ?? 0;
  for (const e of events) {
    if (e.k === "add") {
      if (made.has(e.id)) continue;
      const twin = e.attempt.attemptId
        ? byId.get(e.attempt.attemptId)
        : undefined;
      if (twin) {
        made.set(e.id, twin); // two windows recovered the same attempt
        continue;
      }
      const attempt: Attempt = {
        ...e.attempt,
        attemptId: e.attempt.attemptId ?? null,
        suiteHash: e.attempt.suiteHash ?? "",
        n: ++n,
      };
      log.push(attempt);
      if (attempt.attemptId) byId.set(attempt.attemptId, attempt);
      made.set(e.id, attempt);
      prune(log);
    } else {
      const a = byId.get(e.attemptId);
      if (!a || !mayMove(a.status, e.status)) continue;
      a.status = e.status;
      if (e.server) a.server = e.server;
    }
  }
  // `seen`: every attempt id ever added, including ones pruned since, so a refresh does not add them again.
  return { log, made, seen: new Set(byId.keys()) };
}

/**
 * `account` says who is signed in to a site now: each account has its own log of a
 * lab, so one learner never sees another's attempts on a shared computer.
 * Without it (or signed out) the log is the shared one from before accounts.
 *
 * A lab's history is `log.json` (the old format, only read now) plus `log.jsonl`, where
 * every change is one appended line: no window rewrites a file another window writes, so
 * no lock is needed and none can drop another's change.
 */
export function createAttempts(
  root: string,
  account: (site: string) => Promise<string | undefined> = async () =>
    undefined,
  /** Where a trouble that must not stop a save is told; the extension host's log by default. */
  log: (line: string) => void = (line) => console.warn(line),
): Attempts {
  const whoIs = async (labKey: string): Promise<Account> =>
    (await account(labKey.slice(0, labKey.indexOf("|")))) ?? null;
  const dirOf = (labKey: string, who: Account) =>
    join(root, "attempts", sha256(who ? `${who}\n${labKey}` : labKey));
  /** The lab's folder for `named` (left out: whoever is signed in), and whose it is. */
  const target = async (labKey: string, named?: Account) => {
    const who = named === undefined ? await whoIs(labKey) : named;
    return { who, dir: dirOf(labKey, who) };
  };
  // Calls of one lab from this window run in the order they were made (a status for an attempt
  // added a moment before); other windows are ordered by the file itself.
  const tails = new Map<string, Promise<unknown>>();
  const serial = <T>(labKey: string, work: () => Promise<T>): Promise<T> => {
    const run = (tails.get(labKey) ?? Promise.resolve()).then(work);
    const tail = run.catch(() => {});
    tails.set(labKey, tail);
    void tail.then(() => tails.get(labKey) === tail && tails.delete(labKey));
    return run;
  };
  const indexDir = join(root, "waiting");
  const markerOf = (attemptId: string) => join(indexDir, `${attemptId}.json`);

  /** Oldest first on disk. A log that does not parse is set aside and a new one starts. */
  async function load(file: string): Promise<Attempt[]> {
    const text = await readIfExists(file);
    if (text === undefined) return [];
    try {
      const log = JSON.parse(text);
      if (Array.isArray(log)) return log.map(migrate);
    } catch {
      // fall through to set it aside
    }
    // Another window may have set it aside first.
    await rename(file, join(dirname(file), "log.broken.json")).catch(() => {});
    return [];
  }

  const read = async (dir: string) =>
    fold(
      await load(join(dir, "log.json")),
      parseEvents((await readIfExists(join(dir, "log.jsonl"))) ?? ""),
    );

  /**
   * The line goes out in ONE write, led by a newline so a line torn by a crash only loses
   * itself. (`appendFile` would cut a large record into 512 KB writes, and another window's
   * line could land between them.) A short write (disk full) is an error, not a quiet half line.
   */
  const append = async (dir: string, event: Event) => {
    await mkdir(dir, { recursive: true });
    const data = Buffer.from(`\n${JSON.stringify(event)}\n`);
    const handle = await open(join(dir, "log.jsonl"), "a");
    try {
      const { bytesWritten } = await handle.write(data);
      if (bytesWritten !== data.length)
        throw new Error("log.jsonl: the line was not written whole");
    } finally {
      await handle.close();
    }
  };

  /**
   * One marker per attempt that is waiting or checking, written before its line in the log:
   * a crash leaves a marker without an attempt (harmless, readers check the log), never an
   * attempt without a marker. Nobody signed in (the shared log): none, no token could send it.
   */
  async function mark(labKey: string, who: Account, attemptId: string | null) {
    if (!who || !attemptId || !MARKER_SAFE.test(attemptId)) return;
    const file = markerOf(attemptId);
    try {
      await mkdir(indexDir, { recursive: true });
      await writeAtomic(file, JSON.stringify({ labKey, account: who }));
    } catch (error) {
      // Two windows writing the same marker (Windows refuses the second rename): it is there, with the same text.
      if (
        await stat(file).then(
          () => true,
          () => false,
        )
      )
        return;
      // The index only helps find the attempt later: saving the attempt never depends on it.
      log(`attempts: could not write the waiting index — ${String(error)}`);
    }
  }
  const unmark = async (attemptId: string | null) => {
    if (!attemptId || !MARKER_SAFE.test(attemptId)) return;
    try {
      await rm(markerOf(attemptId), { force: true });
    } catch (error) {
      // A leftover marker is harmless: readers check the history.
      log(`attempts: could not clear the waiting index — ${String(error)}`);
    }
  };

  return {
    who: whoIs,
    async waiting() {
      const found: WaitingLab[] = [];
      const labs = new Map<string, WaitingLab[]>();
      for (const name of await readdir(indexDir).catch(() => [])) {
        if (!name.endsWith(".json")) continue;
        try {
          const m = JSON.parse(
            (await readIfExists(join(indexDir, name))) ?? "null",
          );
          if (typeof m?.labKey !== "string" || typeof m?.account !== "string")
            continue;
          const key = `${m.account}\n${m.labKey}`;
          labs.set(key, [
            ...(labs.get(key) ?? []),
            {
              labKey: m.labKey,
              account: m.account,
              attemptId: name.slice(0, -".json".length),
            },
          ]);
        } catch {
          // a marker half written by a crash: skipped
        }
      }
      for (const markers of labs.values()) {
        const { labKey, account } = markers[0]!;
        try {
          const { log } = await read(dirOf(labKey, account));
          for (const m of markers) {
            const a = log.find((x) => x.attemptId === m.attemptId);
            if (a && !answered(a.status)) found.push(m);
            else if (a)
              await unmark(m.attemptId); // answered: a leftover
            else {
              // Not in the log: an add may be in progress, so only an old one goes.
              const age =
                Date.now() -
                ((await stat(markerOf(m.attemptId)).catch(() => undefined))
                  ?.mtimeMs ?? Date.now());
              if (age > ORPHAN_MARKER_MS) await unmark(m.attemptId);
            }
          }
        } catch {
          found.push(...markers); // this lab's log cannot be read: not provably answered, and not hiding the others
        }
      }
      return found;
    },
    async list(labKey, who) {
      return (await read((await target(labKey, who)).dir)).log.reverse();
    },
    add: (labKey, files, report, versionId, meta, who) =>
      serial(labKey, async () => {
        await mkdir(join(root, "blobs"), { recursive: true });
        const hashes: Record<string, string> = {};
        for (const f of files) {
          const hash = sha256(f.content);
          hashes[f.path] = hash;
          await writeBlob(root, hash, f.content); // same text, same file
        }
        const { dir, who: owner } = await target(labKey, who);
        const status = meta?.status ?? "local";
        if (status === "waiting" || status === "checking")
          await mark(labKey, owner, meta?.attemptId ?? null);
        const id = randomUUID();
        await append(dir, {
          k: "add",
          id,
          attempt: {
            at: new Date().toISOString(),
            versionId,
            files: hashes,
            passed: report.results.filter((r) => r.passed).length,
            total: report.results.length,
            results: report.results,
            status,
            attemptId: meta?.attemptId ?? null,
            suiteHash: meta?.suiteHash ?? "",
          },
        });
        return (await read(dir)).made.get(id)!;
      }),
    async files(labKey, n, who) {
      const attempt = (await read((await target(labKey, who)).dir)).log.find(
        (a) => a.n === n,
      );
      if (!attempt) return [];
      return Promise.all(
        Object.entries(attempt.files).map(async ([path, hash]) => ({
          path,
          content: await readFile(join(root, "blobs", hash), "utf8"),
        })),
      );
    },
    setStatus: (labKey, attemptId, status, server, who) =>
      serial(labKey, async () => {
        const { dir } = await target(labKey, who);
        let attempt = (await read(dir)).log.find(
          (a) => a.attemptId === attemptId,
        );
        if (attempt && mayMove(attempt.status, status)) {
          await append(dir, {
            k: "status",
            attemptId,
            status,
            ...(server && { server }),
          });
          // As the history now has it: another window's line may have got in first.
          attempt =
            (await read(dir)).log.find((a) => a.attemptId === attemptId) ??
            attempt;
        }
        if (attempt && answered(attempt.status)) await unmark(attemptId);
        return attempt;
      }),
    mergeServer: (labKey, rows, tests, who) =>
      serial(labKey, async () => {
        const { dir, who: owner } = await target(labKey, who);
        const { log, seen } = await read(dir);
        let changed = false;
        const ordered = rows
          .filter((r) => r.source === "editor" && r.attemptId)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        for (const row of ordered) {
          // Another computer's attempt: the server's result is the only one we have.
          const status: AttemptStatus =
            row.status === "checking"
              ? "checking"
              : row.status === "error"
                ? "not-checked"
                : "confirmed";
          const server: ServerResult = {
            passed: row.passedCount,
            total: row.totalCount,
            results: serverResults(row.results, tests),
            nodeVersion: null,
            ...(rerunOf(row) && { rerun: true }),
          };
          const known = log.find((a) => a.attemptId === row.attemptId);
          if (known) {
            // Only a waiting or checking attempt takes the server's word, and
            // "confirmed" needs the server to agree with the local pass.
            if (
              (known.status === "waiting" || known.status === "checking") &&
              status !== known.status
            ) {
              const localPass = known.total > 0 && known.passed === known.total;
              const next =
                status === "confirmed" && localPass !== row.passed
                  ? "different"
                  : status;
              await append(dir, {
                k: "status",
                attemptId: row.attemptId!,
                status: next,
                ...(status === "confirmed" && { server }),
              });
              known.status = next;
              changed = true;
              if (answered(next)) await unmark(row.attemptId);
            }
            continue;
          }
          // Dropped from the history to stay under the cap: not brought back on every refresh.
          if (!row.files || seen.has(row.attemptId!)) continue;
          await mkdir(join(root, "blobs"), { recursive: true });
          const hashes: Record<string, string> = {};
          for (const f of row.files) {
            hashes[f.path] = sha256(f.content);
            await writeBlob(root, hashes[f.path]!, f.content);
          }
          if (status === "checking") await mark(labKey, owner, row.attemptId);
          await append(dir, {
            k: "add",
            id: randomUUID(),
            attempt: {
              at: row.createdAt,
              versionId: "",
              files: hashes,
              passed: row.passedCount,
              total: row.totalCount,
              results: serverResults(row.results, tests),
              status,
              attemptId: row.attemptId,
              suiteHash: "",
              server,
            },
          });
          changed = true;
        }
        return changed;
      }),
  };
}
