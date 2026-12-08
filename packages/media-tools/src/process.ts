import { spawn } from "node:child_process";

// Tracks every live yt-dlp/ffmpeg/packager child so a SIGINT/SIGTERM (or a
// per-call timeout) can terminate the whole tree instead of orphaning it.
const activeChildren = new Set<ReturnType<typeof spawn>>();

export const QUICK_PROCESS_TIMEOUT_MS = 30_000; // --version/--help/which/-U pings
export const METADATA_PROCESS_TIMEOUT_MS = 5 * 60_000; // --dump-single-json probes, archive extraction
export const DOWNLOAD_PROCESS_TIMEOUT_MS =
  Number(process.env.VEOLMS_IMPORT_PROCESS_TIMEOUT_MS) || 60 * 60_000; // actual video/subtitle download & ffmpeg encode

const MAX_BUFFERED_OUTPUT_BYTES = 2 * 1024 * 1024; // cap retained stdout/stderr per process

function capAppend(
  existing: string,
  addition: string,
  maxBytes: number,
): string {
  const combined = existing + addition;
  return combined.length <= maxBytes
    ? combined
    : combined.slice(combined.length - maxBytes);
}

/**
 * Children started with `dieWithParent` lead their own process group (the
 * watchdog shell, the program and the watchdog's helpers); they are
 * signalled as a group so nothing of them is left behind.
 */
const groupLeaders = new WeakSet<ReturnType<typeof spawn>>();

function signalChild(
  child: ReturnType<typeof spawn>,
  signal: NodeJS.Signals,
): void {
  if (groupLeaders.has(child) && child.pid) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // the group is gone; fall through to the child itself
    }
  }
  child.kill(signal);
}

/** Best-effort kill of a child and, on Windows, its full descendant tree. */
export function killProcessTree(child: ReturnType<typeof spawn>): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null)
    return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
      shell: false,
      windowsHide: true,
    }).on("error", () => {});
    return;
  }
  try {
    signalChild(child, "SIGTERM");
  } catch {
    // already gone
  }
  setTimeout(() => {
    try {
      if (child.exitCode === null && child.signalCode === null)
        signalChild(child, "SIGKILL");
    } catch {
      // already gone
    }
  }, 5000).unref();
}

/**
 * A `/bin/sh` wrapper that runs a program and stops it when this Node
 * process dies, even by SIGKILL or the OOM killer (Node has no
 * `prctl(PR_SET_PDEATHSIG)`). The wrapper's stdin is a pipe whose only
 * writer is this process: when this process dies the kernel closes it, the
 * watchdog's `read` sees end-of-file at once, and the program gets SIGTERM
 * (then SIGKILL after 5 s). The program's stdout/stderr are the wrapper's,
 * so progress output is unchanged; its exit code is the wrapper's; a
 * SIGTERM to the wrapper is passed on to it. The program itself gets
 * /dev/null as stdin.
 */
export const PARENT_WATCHDOG_SCRIPT = [
  "exec 3<&0",
  '"$@" </dev/null 3<&- &',
  "pid=$!",
  "trap 'kill -TERM \"$pid\" 2>/dev/null' TERM INT HUP",
  '(while read -r _ <&3; do :; done; kill -TERM "$pid" 2>/dev/null; sleep 5; kill -KILL "$pid" 2>/dev/null) </dev/null >/dev/null 2>&1 &',
  "watchdog=$!",
  "exec 3<&-",
  'wait "$pid"; code=$?',
  'while kill -0 "$pid" 2>/dev/null; do wait "$pid"; code=$?; done',
  'kill "$watchdog" 2>/dev/null',
  'exit "$code"',
].join("\n");

/** The command that runs `cmd args` under {@link PARENT_WATCHDOG_SCRIPT}. */
export function parentWatchdogCommand(
  cmd: string,
  args: readonly string[],
): { cmd: string; args: string[] } {
  return {
    cmd: "/bin/sh",
    args: ["-c", PARENT_WATCHDOG_SCRIPT, "veolms-watchdog", cmd, ...args],
  };
}

/** Terminates every currently tracked child process (used on shutdown). */
export function killAllActiveChildren(): void {
  for (const child of [...activeChildren]) {
    killProcessTree(child);
  }
}

export interface RunProcessOptions {
  onProgress?: (data: string) => void;
  /** Standard output only (e.g. ffmpeg `-progress pipe:1` lines). */
  onStdout?: (data: string) => void;
  /** Kill the process (and reject success on close) once exceeded. */
  timeoutMs?: number;
  /** Kill the process when aborted; the result then has `aborted: true`. */
  signal?: AbortSignal;
  cwd?: string;
  /**
   * Stop the process when this Node process dies, even by SIGKILL (see
   * {@link PARENT_WATCHDOG_SCRIPT}). Not on Windows.
   */
  dieWithParent?: boolean;
}

export interface RunProcessResult {
  stdout: string;
  stderr: string;
  code: number;
  timedOut: boolean;
  aborted: boolean;
}

export async function runProcess(
  cmd: string,
  args: string[],
  options?: RunProcessOptions,
): Promise<RunProcessResult> {
  if (options?.signal?.aborted) {
    return { stdout: "", stderr: "", code: -1, timedOut: false, aborted: true };
  }
  const watched =
    Boolean(options?.dieWithParent) && process.platform !== "win32";
  const command = watched
    ? parentWatchdogCommand(cmd, args)
    : { cmd, args: [...args] };
  return new Promise((resolve, reject) => {
    const proc = spawn(command.cmd, command.args, {
      shell: false,
      windowsHide: true,
      cwd: options?.cwd,
      // Its own process group, so a kill reaches the program and the
      // watchdog together; stdin stays an open pipe (never written or
      // ended) that only closes when this process exits.
      detached: watched,
      stdio: "pipe",
    });
    if (watched) groupLeaders.add(proc);
    activeChildren.add(proc);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    let timer: NodeJS.Timeout | undefined;

    if (options?.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(proc);
      }, options.timeoutMs);
    }
    const onAbort = () => {
      aborted = true;
      killProcessTree(proc);
    };
    options?.signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      options?.signal?.removeEventListener("abort", onAbort);
      activeChildren.delete(proc);
    };

    proc.stdout.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stdout = capAppend(stdout, text, MAX_BUFFERED_OUTPUT_BYTES);
      if (options?.onStdout) options.onStdout(text);
      if (options?.onProgress) options.onProgress(text);
    });

    proc.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stderr = capAppend(stderr, text, MAX_BUFFERED_OUTPUT_BYTES);
      if (options?.onProgress) options.onProgress(text);
    });

    proc.on("error", (err) => {
      cleanup();
      reject(err);
    });
    proc.on("close", (code) => {
      cleanup();
      // A null code means the process died to a signal (our timeout kill,
      // an external kill, or shutdown) — never treat that as success (0).
      resolve({ stdout, stderr, code: code ?? -1, timedOut, aborted });
    });
  });
}
