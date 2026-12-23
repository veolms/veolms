import { mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { CheckReport, CheckResult } from "@veolms/code-checker";
import type {
  CodingFile,
  CodingSubmissionSummary,
  CodingTests,
  SubmitCodingResponse,
} from "@veolms/contracts";

import { withFileLock } from "./file-lock.ts";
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
} {
  const { check } = response;
  if (check.status === "checking") return { status: "checking" };
  if (check.status === "error") return { status: "not-checked" };
  return {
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
  s === "waiting" ? 0 : s === "checking" ? 1 : 2;
/** An attempt goes waiting, checking, then a verdict; a late write never moves it back. */
export const mayMove = (from: AttemptStatus, to: AttemptStatus) =>
  stage(to) >= stage(from);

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

/** A lab where an account has an attempt still waiting to be sealed and sent. */
export interface WaitingLab {
  labKey: string;
  account: string;
}

export interface Attempts {
  /**
   * Every lab and account with an attempt still waiting, kept on disk so a window
   * finds them at start-up without the lab folder being opened. Whose they are is
   * `account`: a caller sends only what belongs to the account signed in.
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

/**
 * `account` says who is signed in to a site now: each account has its own log of a
 * lab, so one learner never sees another's attempts on a shared computer.
 * Without it (or signed out) the log is the shared one from before accounts.
 */
export function createAttempts(
  root: string,
  account: (site: string) => Promise<string | undefined> = async () =>
    undefined,
): Attempts {
  const whoIs = async (labKey: string): Promise<Account> =>
    (await account(labKey.slice(0, labKey.indexOf("|")))) ?? null;
  const keyOf = (labKey: string, who: Account) =>
    sha256(who ? `${who}\n${labKey}` : labKey);
  /** The log file of a lab for `named` (left out: whoever is signed in), and whose it is. */
  const logFor = async (labKey: string, named?: Account) => {
    const who = named === undefined ? await whoIs(labKey) : named;
    return {
      who,
      file: join(root, "attempts", keyOf(labKey, who), "log.json"),
    };
  };
  const indexDir = join(root, "waiting");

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
    await rename(file, join(dirname(file), "log.broken.json"));
    return [];
  }

  // `file` is looked up once per change, so a sign-in switch in between cannot move a log to another account.
  const save = async (file: string, log: Attempt[]) => {
    await mkdir(dirname(file), { recursive: true });
    await writeAtomic(file, JSON.stringify(log));
  };

  // One change to a lab's log at a time here (the chain), and one window at a time on disk (the lock):
  // add and setStatus read, change and write the whole file.
  const tails = new Map<string, Promise<unknown>>();
  const serial = <T>(labKey: string, work: () => Promise<T>): Promise<T> => {
    const run = (tails.get(labKey) ?? Promise.resolve()).then(work);
    const tail = run.catch(() => {});
    tails.set(labKey, tail);
    void tail.then(() => tails.get(labKey) === tail && tails.delete(labKey));
    return run;
  };
  /** Reads, changes and writes the log of `file` while no other window does the same. */
  const locked = <T>(file: string, work: () => Promise<T>) =>
    withFileLock(join(dirname(file), "log.lock"), work);

  /**
   * One marker per lab and account while the log has a waiting attempt, written inside the
   * log's lock from what the log says, so the marker and the log never disagree for long.
   * Nobody signed in (the shared log): none, since no token could send it.
   */
  async function indexWaiting(
    labKey: string,
    who: Account,
    log: Attempt[],
  ): Promise<void> {
    if (!who) return;
    const marker = join(indexDir, `${keyOf(labKey, who)}.json`);
    if (log.some((a) => a.status === "waiting")) {
      await mkdir(indexDir, { recursive: true });
      await writeAtomic(marker, JSON.stringify({ labKey, account: who }));
    } else await rm(marker, { force: true });
  }

  return {
    who: whoIs,
    async waiting() {
      const found: WaitingLab[] = [];
      for (const name of await readdir(indexDir).catch(() => [])) {
        try {
          const m = JSON.parse(
            (await readIfExists(join(indexDir, name))) ?? "null",
          );
          if (typeof m?.labKey === "string" && typeof m?.account === "string")
            found.push({ labKey: m.labKey, account: m.account });
        } catch {
          // a marker half written by a crash: skipped, the next change to the log writes it again
        }
      }
      return found;
    },
    async list(labKey, who) {
      return (await load((await logFor(labKey, who)).file)).reverse();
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
        const { file, who: owner } = await logFor(labKey, who);
        return locked(file, async () => {
          const log = await load(file);
          const attempt: Attempt = {
            n: (log.at(-1)?.n ?? 0) + 1,
            at: new Date().toISOString(),
            versionId,
            files: hashes,
            passed: report.results.filter((r) => r.passed).length,
            total: report.results.length,
            results: report.results,
            status: meta?.status ?? "local",
            attemptId: meta?.attemptId ?? null,
            suiteHash: meta?.suiteHash ?? "",
          };
          log.push(attempt);
          prune(log);
          await save(file, log);
          await indexWaiting(labKey, owner, log);
          return attempt;
        });
      }),
    async files(labKey, n, who) {
      const attempt = (await load((await logFor(labKey, who)).file)).find(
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
        const { file, who: owner } = await logFor(labKey, who);
        return locked(file, async () => {
          const log = await load(file);
          const attempt = log.find((a) => a.attemptId === attemptId);
          if (!attempt || !mayMove(attempt.status, status)) return attempt;
          attempt.status = status;
          if (server) attempt.server = server;
          await save(file, log);
          await indexWaiting(labKey, owner, log);
          return attempt;
        });
      }),
    mergeServer: (labKey, rows, tests, who) =>
      serial(labKey, async () => {
        const { file, who: owner } = await logFor(labKey, who);
        return locked(file, async () => {
          const log = await load(file);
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
                const localPass =
                  known.total > 0 && known.passed === known.total;
                known.status =
                  status === "confirmed" && localPass !== row.passed
                    ? "different"
                    : status;
                if (status === "confirmed") known.server = server;
                changed = true;
              }
              continue;
            }
            if (!row.files) continue;
            await mkdir(join(root, "blobs"), { recursive: true });
            const hashes: Record<string, string> = {};
            for (const f of row.files) {
              hashes[f.path] = sha256(f.content);
              await writeBlob(root, hashes[f.path]!, f.content);
            }
            log.push({
              n: (log.at(-1)?.n ?? 0) + 1,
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
            });
            changed = true;
          }
          if (!changed) return false;
          prune(log);
          await save(file, log);
          await indexWaiting(labKey, owner, log);
          return true;
        });
      }),
  };
}
