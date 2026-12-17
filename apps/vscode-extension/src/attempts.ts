import { mkdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";

import type { CheckReport, CheckResult } from "@veolms/code-checker";
import type {
  CodingFile,
  CodingSubmissionSummary,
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
}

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

/** What the server's answer means for the attempt. */
export function answerToStatus(response: SubmitCodingResponse): {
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
      results: check.results as CheckResult[],
      nodeVersion: check.serverNodeVersion,
    },
  };
}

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

export interface Attempts {
  /** Newest first. */
  list(labKey: string): Promise<Attempt[]>;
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
  ): Promise<Attempt>;
  files(labKey: string, n: number): Promise<CodingFile[]>;
  setStatus(
    labKey: string,
    attemptId: string,
    status: AttemptStatus,
    server?: ServerResult,
  ): Promise<void>;
  /** The learner's attempts as the server has them; true when the log changed. */
  mergeServer(
    labKey: string,
    rows: CodingSubmissionSummary[],
  ): Promise<boolean>;
}

export function createAttempts(root: string): Attempts {
  const dirFor = (labKey: string) => join(root, "attempts", sha256(labKey));
  const logFor = (labKey: string) => join(dirFor(labKey), "log.json");

  /** Oldest first on disk. A log that does not parse is set aside and a new one starts. */
  async function load(labKey: string): Promise<Attempt[]> {
    const text = await readIfExists(logFor(labKey));
    if (text === undefined) return [];
    try {
      const log = JSON.parse(text);
      if (Array.isArray(log)) return log.map(migrate);
    } catch {
      // fall through to set it aside
    }
    await rename(logFor(labKey), join(dirFor(labKey), "log.broken.json"));
    return [];
  }

  const save = async (labKey: string, log: Attempt[]) => {
    await mkdir(dirFor(labKey), { recursive: true });
    await writeAtomic(logFor(labKey), JSON.stringify(log));
  };

  // One change to a lab's log at a time: add and setStatus read, change and write the whole file.
  // shortcut: serialised inside this window only; two windows writing one lab's log at once can still lose a change.
  const tails = new Map<string, Promise<unknown>>();
  const serial = <T>(labKey: string, work: () => Promise<T>): Promise<T> => {
    const run = (tails.get(labKey) ?? Promise.resolve()).then(work);
    const tail = run.catch(() => {});
    tails.set(labKey, tail);
    void tail.then(() => tails.get(labKey) === tail && tails.delete(labKey));
    return run;
  };

  return {
    async list(labKey) {
      return (await load(labKey)).reverse();
    },
    add: (labKey, files, report, versionId, meta) =>
      serial(labKey, async () => {
        await mkdir(join(root, "blobs"), { recursive: true });
        const hashes: Record<string, string> = {};
        for (const f of files) {
          const hash = sha256(f.content);
          hashes[f.path] = hash;
          await writeAtomic(join(root, "blobs", hash), f.content); // same text, same file
        }
        const log = await load(labKey);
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
        // Past the cap, the oldest failed attempts go first; passed ones stay.
        // shortcut: blobs of dropped attempts stay on disk, sweep them if storage grows.
        for (let i = 0; log.length > MAX_ATTEMPTS && i < log.length;) {
          if (log[i]!.passed < log[i]!.total || log[i]!.total === 0)
            log.splice(i, 1);
          else i++;
        }
        await save(labKey, log);
        return attempt;
      }),
    async files(labKey, n) {
      const attempt = (await load(labKey)).find((a) => a.n === n);
      if (!attempt) return [];
      return Promise.all(
        Object.entries(attempt.files).map(async ([path, hash]) => ({
          path,
          content: await readFile(join(root, "blobs", hash), "utf8"),
        })),
      );
    },
    setStatus: (labKey, attemptId, status, server) =>
      serial(labKey, async () => {
        const log = await load(labKey);
        const attempt = log.find((a) => a.attemptId === attemptId);
        if (!attempt) return;
        attempt.status = status;
        if (server) attempt.server = server;
        await save(labKey, log);
      }),
    mergeServer: (labKey, rows) =>
      serial(labKey, async () => {
        const log = await load(labKey);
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
            results: row.results as CheckResult[],
            nodeVersion: null,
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
            await writeAtomic(join(root, "blobs", hashes[f.path]!), f.content);
          }
          log.push({
            n: (log.at(-1)?.n ?? 0) + 1,
            at: row.createdAt,
            versionId: "",
            files: hashes,
            passed: row.passedCount,
            total: row.totalCount,
            results: row.results as CheckResult[],
            status,
            attemptId: row.attemptId,
            suiteHash: "",
            server,
          });
          changed = true;
        }
        if (!changed) return false;
        // Same cap rule as add: oldest failed attempts go first.
        for (let i = 0; log.length > MAX_ATTEMPTS && i < log.length;) {
          if (log[i]!.passed < log[i]!.total || log[i]!.total === 0)
            log.splice(i, 1);
          else i++;
        }
        await save(labKey, log);
        return true;
      }),
  };
}
