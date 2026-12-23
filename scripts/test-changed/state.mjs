// Safe filesystem and persistent-state helpers for the test:changed runner.
import fs from "node:fs";
import path from "node:path";

const LOCK_RETRY_MS = 50;
const LOCK_TIMEOUT_MS = 10_000;
const STALE_LOCK_MS = 60_000;
const MAX_RANDOM_ATTEMPTS = 100;

export class RunnerError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = "RunnerError";
  }
}

function errorCode(error) {
  return error && typeof error === "object" && "code" in error
    ? error.code
    : undefined;
}

export function isCiEnvironment(env = process.env) {
  const value = String(env.CI ?? "")
    .trim()
    .toLowerCase();
  return value === "true" || value === "1";
}

export function describeFsError(action, target, error) {
  const code = errorCode(error);
  const suffix = code ? ` (${code})` : "";
  return new RunnerError(
    `test:changed could not ${action} ${target}${suffix}: ${error?.message ?? error}`,
    { cause: error },
  );
}

export function ensureDir(dir, what = "directory") {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (error) {
    throw describeFsError(`create ${what}`, dir, error);
  }
}

// Predictable artifact location: .tmp/test-changed by default, or an explicit
// folder relative to the repository (for CI uploads and local debugging).
export function runnerStateDir(repoRoot, env = process.env) {
  const configured = env.TEST_CHANGED_TMP_DIR?.trim();
  return configured
    ? path.resolve(repoRoot, configured)
    : path.join(repoRoot, ".tmp/test-changed");
}

// Writes through a temporary file in the same folder and renames it into place,
// so a crash or full disk never leaves half-written metadata.
export function writeFileAtomic(file, content, { encoding = "utf8" } = {}) {
  const dir = path.dirname(file);
  ensureDir(dir, "output directory");
  let temp;
  let fd;
  try {
    for (let attempt = 0; attempt < MAX_RANDOM_ATTEMPTS; attempt += 1) {
      const suffix = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      temp = path.join(dir, `.${path.basename(file)}.${suffix}.tmp`);
      try {
        fd = fs.openSync(temp, "wx", 0o666);
        break;
      } catch (error) {
        if (errorCode(error) !== "EEXIST") throw error;
        temp = undefined;
      }
    }
    if (fd === undefined) throw new Error("could not reserve a temporary file");
    fs.writeFileSync(fd, content, { encoding });
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temp, file);
    temp = undefined;
  } catch (error) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Nothing more can be done cleanly; the original error is more useful.
      }
    }
    if (temp !== undefined) {
      try {
        fs.unlinkSync(temp);
      } catch {
        // The temporary file is runner-owned; leaving it is safer than hiding the error.
      }
    }
    throw describeFsError("write", file, error);
  }
}

// Reads persisted JSON without throwing on missing, cut-off or corrupted state.
// Returns { value, error } so callers can report corruption explicitly.
export function readJsonState(file, { fallback = null } = {}) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return { value: fallback, error: null, corrupt: false };
    }
    return {
      value: fallback,
      error: describeFsError("read", file, error),
      corrupt: false,
    };
  }
  try {
    return { value: JSON.parse(text), error: null, corrupt: false };
  } catch (error) {
    return {
      value: fallback,
      error: new RunnerError(
        `test:changed could not parse ${file}: ${error.message}`,
        { cause: error },
      ),
      corrupt: true,
    };
  }
}

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to another user.
    return errorCode(error) === "EPERM";
  }
}

function readLockInfo(lockPath) {
  let stat;
  try {
    stat = fs.statSync(lockPath);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    return { info: null, mtimeMs: 0, readError: error };
  }
  try {
    const text = fs.readFileSync(lockPath, "utf8");
    const info = JSON.parse(text);
    return { info, mtimeMs: stat.mtimeMs };
  } catch (error) {
    return { info: null, mtimeMs: stat.mtimeMs, readError: error };
  }
}

function lockIsStale(lock, now, staleMs) {
  if (!lock) return false;
  if (lock.readError) {
    // The owner creates the lock file and writes its info immediately. Give a
    // fresh but still-empty/corrupted file a short grace period so two starters
    // do not delete each other's live lock.
    return now - lock.mtimeMs > Math.min(staleMs, 5_000);
  }
  if (!lock.info || typeof lock.info !== "object") {
    return now - lock.mtimeMs > Math.min(staleMs, 5_000);
  }
  if (!Number.isInteger(lock.info.pid) || lock.info.pid <= 0) {
    return now - lock.mtimeMs > Math.min(staleMs, 5_000);
  }
  // A live owner always keeps its lock. A crashed run leaves a dead pid, which
  // is cleaned up immediately; a live but wedged run gives an actionable
  // timeout error instead of risking two writers to last.json.
  return !processIsAlive(lock.info.pid);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Serializes stale-lock removal so an observation made before another runner
// replaced the lock can never unlink that runner's replacement.
function recoverStaleLock({
  lockPath,
  recoveryPath,
  staleMs,
  token,
  onWarning,
}) {
  let fd;
  try {
    fd = fs.openSync(recoveryPath, "wx", 0o600);
  } catch (error) {
    if (errorCode(error) !== "EEXIST") {
      throw describeFsError("create recovery lock", recoveryPath, error);
    }
    const guard = readLockInfo(recoveryPath);
    if (guard && lockIsStale(guard, Date.now(), staleMs)) {
      const latestGuard = readLockInfo(recoveryPath);
      if (latestGuard && lockIsStale(latestGuard, Date.now(), staleMs)) {
        try {
          fs.unlinkSync(recoveryPath);
        } catch (unlinkError) {
          if (errorCode(unlinkError) !== "ENOENT") {
            throw describeFsError(
              "remove stale recovery lock",
              recoveryPath,
              unlinkError,
            );
          }
        }
      }
    }
    return false;
  }

  let guardWritten = false;
  try {
    try {
      fs.writeFileSync(
        fd,
        JSON.stringify({
          pid: process.pid,
          token,
          startedAt: new Date().toISOString(),
        }),
      );
      fs.closeSync(fd);
      fd = undefined;
      guardWritten = true;
    } catch (error) {
      throw describeFsError("initialize recovery lock", recoveryPath, error);
    }

    const latest = readLockInfo(lockPath);
    if (latest && lockIsStale(latest, Date.now(), staleMs)) {
      try {
        fs.unlinkSync(lockPath);
      } catch (unlinkError) {
        if (errorCode(unlinkError) !== "ENOENT") {
          throw describeFsError("remove stale lock", lockPath, unlinkError);
        }
      }
    }
    return true;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // The original lock error is more useful than a close failure.
      }
    }
    if (guardWritten) {
      try {
        const current = JSON.parse(fs.readFileSync(recoveryPath, "utf8"));
        if (current?.token === token) fs.unlinkSync(recoveryPath);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") {
          onWarning(
            `could not release recovery lock ${recoveryPath}: ${error.message}`,
          );
        }
      }
    } else {
      try {
        fs.unlinkSync(recoveryPath);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") {
          onWarning(
            `could not clean up recovery lock ${recoveryPath}: ${error.message}`,
          );
        }
      }
    }
  }
}

// A short-lived local lock around read/merge/write of persistent runner metadata.
// The lock is only held for the metadata update, never while tests run.
export async function withFileLock(lockPath, fn, options = {}) {
  const timeoutMs = options.timeoutMs ?? LOCK_TIMEOUT_MS;
  const staleMs = options.staleMs ?? STALE_LOCK_MS;
  const onWarning =
    options.onWarning ??
    ((message) => console.warn(`test:changed: warning: ${message}`));
  ensureDir(path.dirname(lockPath), "lock directory");
  const token = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const deadline = Date.now() + timeoutMs;
  const recoveryPath = `${lockPath}.recovery`;

  while (true) {
    let fd;
    try {
      fd = fs.openSync(lockPath, "wx", 0o600);
    } catch (error) {
      if (errorCode(error) !== "EEXIST") {
        throw describeFsError("create lock", lockPath, error);
      }
      const lock = readLockInfo(lockPath);
      if (lock === null) continue;
      if (lockIsStale(lock, Date.now(), staleMs)) {
        if (
          recoverStaleLock({
            lockPath,
            recoveryPath,
            staleMs,
            token,
            onWarning,
          })
        ) {
          continue;
        }
      }
      if (Date.now() >= deadline) {
        const owner = lock.info
          ? `pid ${lock.info.pid}, started ${lock.info.startedAt ?? "unknown"}`
          : "unknown owner";
        throw new RunnerError(
          `test:changed could not acquire ${lockPath} within ${timeoutMs} ms (${owner}). Remove it only if that process is no longer running.`,
        );
      }
      await sleep(LOCK_RETRY_MS);
      continue;
    }

    try {
      fs.writeFileSync(
        fd,
        JSON.stringify({
          pid: process.pid,
          token,
          startedAt: new Date().toISOString(),
        }),
      );
      fs.closeSync(fd);
      fd = undefined;
    } catch (error) {
      // Close before removing so cleanup also works on Windows.
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // The initialization error is the one worth reporting.
        }
        fd = undefined;
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // Best effort: the original lock write error is what matters.
      }
      throw describeFsError("initialize lock", lockPath, error);
    }

    try {
      return await fn();
    } finally {
      try {
        const current = JSON.parse(fs.readFileSync(lockPath, "utf8"));
        if (current?.token === token) fs.unlinkSync(lockPath);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") {
          onWarning(`could not release lock ${lockPath}: ${error.message}`);
        }
      }
    }
  }
}

// Atomically read, update and replace a JSON file under a local lock.
export async function updateJsonFileLocked(
  file,
  updater,
  { onCorrupt, onWarning, ...lockOptions } = {},
) {
  return withFileLock(
    `${file}.lock`,
    async () => {
      const { value, error, corrupt } = readJsonState(file, {
        fallback: null,
      });
      if (error) {
        // A filesystem read error must not be mistaken for corruption and
        // replace state that could not be inspected. Malformed JSON is safe
        // to rebuild.
        if (!corrupt) throw error;
        if (onCorrupt) onCorrupt(error);
      }
      const next = await updater(value);
      writeFileAtomic(file, JSON.stringify(next, null, 2));
      return next;
    },
    { onWarning, ...lockOptions },
  );
}
