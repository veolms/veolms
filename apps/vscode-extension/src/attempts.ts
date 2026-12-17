import { mkdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";

import type { CheckReport, CheckResult } from "@veolms/code-checker";
import type { CodingFile } from "@veolms/contracts";

import { writeAtomic } from "./lab-suite.ts";
import { readIfExists, sha256 } from "./local-fs.ts";

export const MAX_ATTEMPTS = 500;

export interface Attempt {
  n: number;
  at: string;
  versionId: string;
  /** path -> sha256 of the text (the text lives in blobs/<sha256>). */
  files: Record<string, string>;
  passed: number;
  total: number;
  results: CheckResult[];
  sent: "sent" | "not-sent";
  passedOnServer?: boolean;
}

export interface Attempts {
  /** Newest first. */
  list(labKey: string): Promise<Attempt[]>;
  add(
    labKey: string,
    files: CodingFile[],
    report: CheckReport,
    versionId: string,
  ): Promise<Attempt>;
  files(labKey: string, n: number): Promise<CodingFile[]>;
  markSent(labKey: string, n: number, passedOnServer: boolean): Promise<void>;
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
      if (Array.isArray(log)) return log as Attempt[];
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

  return {
    async list(labKey) {
      return (await load(labKey)).reverse();
    },
    async add(labKey, files, report, versionId) {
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
        sent: "not-sent",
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
    },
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
    async markSent(labKey, n, passedOnServer) {
      const log = await load(labKey);
      const attempt = log.find((a) => a.n === n);
      if (!attempt) return;
      attempt.sent = "sent";
      attempt.passedOnServer = passedOnServer;
      await save(labKey, log);
    },
  };
}
