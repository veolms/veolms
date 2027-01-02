/**
 * The state of the computer a run was taken on: free memory, how busy the
 * processor is, free disk space. A measurement on a starved computer is not
 * a measurement, so each case checks before it starts a browser.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const GB = 1024 ** 3;

export const freeMemoryGb = (): number =>
  Math.round((os.freemem() / GB) * 100) / 100;

/** Waits until `minGb` of memory is free, at most `waitSeconds`. */
export async function waitForMemory(
  minGb: number,
  waitSeconds: number,
): Promise<{ ok: boolean; freeGb: number; waitedSeconds: number }> {
  const started = Date.now();
  for (;;) {
    const freeGb = freeMemoryGb();
    const waitedSeconds = Math.round((Date.now() - started) / 1000);
    if (freeGb >= minGb) return { ok: true, freeGb, waitedSeconds };
    if (waitedSeconds >= waitSeconds) {
      return { ok: false, freeGb, waitedSeconds };
    }
    await sleep(5_000);
  }
}

/** Share of processor time in use over `ms`, in percent, all cores. */
export async function processorBusyPercent(ms = 500): Promise<number> {
  const snapshot = () => {
    let idle = 0;
    let all = 0;
    for (const cpu of os.cpus()) {
      const times = cpu.times;
      idle += times.idle;
      all += times.idle + times.user + times.sys + times.irq + times.nice;
    }
    return { idle, all };
  };
  const before = snapshot();
  await sleep(ms);
  const after = snapshot();
  const all = after.all - before.all;
  return all > 0 ? Math.round(100 * (1 - (after.idle - before.idle) / all)) : 0;
}

/** Free space on the disk that holds `directory`, in GB (null: unknown). */
export function freeDiskGb(directory: string): number | null {
  try {
    const stats = fs.statfsSync(directory);
    return Math.round(((stats.bavail * stats.bsize) / GB) * 10) / 10;
  } catch {
    return null;
  }
}

/**
 * Limits this process to `count` processors (the last ones: on a laptop
 * with fast and slow cores those are the slow ones) and returns a function
 * that lifts the limit. A browser started in between keeps it for its whole
 * life, with every process it starts: that is how a case gets a slower
 * computer, decoders included, which the DevTools "CPU throttling" does not
 * reach. Windows (PowerShell) and Linux (taskset); elsewhere, and when the
 * tool fails, it reports that it did nothing, and the case is not valid.
 */
export function limitProcessors(count: number): {
  applied: boolean;
  note: string;
  lift: () => void;
} {
  const total = os.cpus().length;
  if (count >= total) {
    return {
      applied: true,
      note: `no processor limit needed: ${total} processors in all`,
      lift: () => {},
    };
  }
  const run = (program: string, args: string[]) =>
    execFileSync(program, args, { stdio: "ignore", timeout: 30_000 });
  const all = (1n << BigInt(total)) - 1n;
  const last = all & ~((1n << BigInt(total - count)) - 1n);
  const setters: Partial<Record<NodeJS.Platform, (limited: boolean) => void>> =
    {
      win32: (limited) =>
        run("powershell", [
          "-NoProfile",
          "-Command",
          `(Get-Process -Id ${process.pid}).ProcessorAffinity = ${limited ? last : all}`,
        ]),
      // The main thread is the one that starts the browser.
      linux: (limited) =>
        run("taskset", [
          "-cp",
          limited ? `${total - count}-${total - 1}` : `0-${total - 1}`,
          String(process.pid),
        ]),
    };
  const set = setters[process.platform];
  if (!set) {
    return {
      applied: false,
      note: `processor limit not applied: not implemented on ${process.platform}`,
      lift: () => {},
    };
  }
  try {
    set(true);
  } catch (error) {
    return {
      applied: false,
      note: `processor limit not applied: ${String(error).slice(0, 80)}`,
      lift: () => {},
    };
  }
  return {
    applied: true,
    note: `browser limited to the last ${count} of ${total} processors`,
    lift: () => {
      try {
        set(false);
      } catch {
        // The worker ends with the run anyway.
      }
    },
  };
}
