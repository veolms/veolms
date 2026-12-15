import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { S3StorageService } from "@veolms/storage";
import { runProcess, type RunProcessResult } from "@veolms/media-tools";
import type { WorkerConfig } from "./config.ts";
import type { Logger } from "./logger.ts";
import type { Db } from "./repository.ts";
import { contentTypeFor, storageKeyFor } from "./keys.ts";
import { JobError } from "./fencing.ts";

/** What a job handler gets from the worker. */
export interface JobContext {
  db: Db;
  storage: S3StorageService;
  config: WorkerConfig;
  logger: Logger;
  ffmpegPath: string;
  ffprobePath: string;
  workerId: string;
  /** This worker's scratch folder; each attempt works in its own subfolder. */
  scratchRoot: string;
  /** Aborted when the worker gives running jobs back (shutdown). */
  shutdown: AbortSignal;
}

/**
 * Runs ffmpeg at the configured OS priority (`nice -n` on Linux). It is
 * stopped when the worker dies, even by SIGKILL, instead of encoding on
 * as an orphan (a reclaimed job would then run twice).
 */
export async function runFfmpeg(
  context: JobContext,
  args: string[],
  options: {
    timeoutMs: number;
    signal: AbortSignal;
    onStdout?: (chunk: string) => void;
  },
): Promise<RunProcessResult> {
  const useNice = context.config.nice > 0 && process.platform === "linux";
  return await runProcess(
    useNice ? "nice" : context.ffmpegPath,
    useNice
      ? ["-n", String(context.config.nice), context.ffmpegPath, ...args]
      : args,
    {
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      onStdout: options.onStdout,
      dieWithParent: true,
    },
  );
}

/** Every file below a folder. */
export async function listFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const walk = async (dir: string) => {
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.push(full);
    }
  };
  if (fs.existsSync(root)) await walk(root);
  return files.sort();
}

/** Uploads files below `localRoot` to `prefix/<relative path>`. */
export async function uploadTree(
  context: JobContext,
  input: {
    localRoot: string;
    prefix: string;
    files: string[];
    signal: AbortSignal;
  },
): Promise<void> {
  const items = input.files.map((file) => ({
    localFilePath: file,
    key: storageKeyFor(input.prefix, input.localRoot, file),
    contentType: contentTypeFor(file),
  }));
  try {
    await context.storage.uploadFiles(items, 6, { signal: input.signal });
  } catch (error) {
    if (input.signal.aborted) throw error;
    throw new JobError(
      "upload_failed",
      `Uploading the output failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Throws the FFmpeg failure as a JobError (the abort case is the caller's). */
export function assertFfmpegSucceeded(
  result: RunProcessResult,
  what: string,
): void {
  if (result.timedOut) {
    throw new JobError("timeout", `${what} took longer than allowed.`);
  }
  if (result.code !== 0) {
    const detail = result.stderr.trim().slice(-1500);
    if (/No space left on device/i.test(detail)) {
      throw new JobError("disk_full", `${what} ran out of disk space.`);
    }
    throw new JobError(
      "ffmpeg_failed",
      `${what} failed (exit ${result.code}): ${detail || "no output"}`,
    );
  }
}
