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

/** The highest `count` of the processors in `mask`. */
export function lastProcessors(mask: bigint, count: number): bigint {
  let last = 0n;
  let left = count;
  for (let bit = BigInt(mask.toString(2).length - 1); bit >= 0n; bit--) {
    if (left > 0 && mask & (1n << bit)) {
      last |= 1n << bit;
      left -= 1;
    }
  }
  return last;
}

/**
 * Limits this process to `count` processors (the last ones: on a laptop
 * with fast and slow cores those are the slow ones) and returns a function
 * that gives back those it had before. A browser started in between keeps it for its whole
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
  const run = (program: string, args: string[]) =>
    execFileSync(program, args, { encoding: "utf8", timeout: 30_000 });
  const own = `(Get-Process -Id ${process.pid}).ProcessorAffinity`;
  const powershell = (command: string) =>
    run("powershell", ["-NoProfile", "-Command", command]);
  // Read and set as a mask, one bit a processor.
  const tools: Partial<
    Record<
      NodeJS.Platform,
      { read: () => bigint; set: (mask: bigint) => unknown }
    >
  > = {
    win32: {
      // Signed: with 64 processors the answer is -1.
      read: () =>
        BigInt.asUintN(64, BigInt(powershell(`[int64]${own}`).trim())),
      set: (mask) => powershell(`${own} = ${BigInt.asIntN(64, mask)}`),
    },
    // The main thread is the one that starts the browser.
    linux: {
      read: () => {
        const answer = run("taskset", ["-p", String(process.pid)]);
        const mask = answer.trim().split(" ").at(-1) ?? "";
        return BigInt(`0x${mask.replaceAll(",", "")}`);
      },
      set: (mask) =>
        run("taskset", ["-p", mask.toString(16), String(process.pid)]),
    },
  };
  const tool = tools[process.platform];
  if (!tool) {
    const all = os.cpus().length;
    if (count >= all) {
      return {
        applied: true,
        note: `no processor limit needed: ${all} processors in all`,
        lift: () => {},
      };
    }
    return {
      applied: false,
      note: `processor limit not applied: not implemented on ${process.platform}`,
      lift: () => {},
    };
  }
  let before: bigint;
  let total: number;
  try {
    before = tool.read();
    // Windows says 0 of a process on several groups of processors.
    if (before === 0n) throw new Error("the processors in use are not known");
    total = before.toString(2).replaceAll("0", "").length;
    if (count >= total) {
      return {
        applied: true,
        note: `no processor limit needed: ${total} processors in all`,
        lift: () => {},
      };
    }
    tool.set(lastProcessors(before, count));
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
        tool.set(before);
      } catch {
        // The worker ends with the run anyway.
      }
    },
  };
}
