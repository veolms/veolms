// Safe filesystem and persistent-state helpers for the test:changed runner.
import fs from "node:fs";
import path from "node:path";

const LOCK_RETRY_MS = 50;
const LOCK_TIMEOUT_MS = 10_000;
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

// Creates a fully written file at `file` without ever exposing partial content:
// the metadata is written to a private temporary file and linked into place
// atomically. Returns false when the destination already exists.
function publishFileExclusive(file, content, what) {
  const dir = path.dirname(file);
  ensureDir(dir, `${what} directory`);
  let temp;
  let fd;
  try {
    for (let attempt = 0; attempt < MAX_RANDOM_ATTEMPTS; attempt += 1) {
      const suffix = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      temp = path.join(dir, `.${path.basename(file)}.${suffix}.tmp`);
      try {
        fd = fs.openSync(temp, "wx", 0o600);
        break;
      } catch (error) {
        if (errorCode(error) !== "EEXIST") throw error;
        temp = undefined;
      }
    }
    if (fd === undefined) throw new Error("could not reserve a temporary file");
    fs.writeFileSync(fd, content, { encoding: "utf8" });
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    try {
      fs.linkSync(temp, file);
      return true;
    } catch (error) {
      if (errorCode(error) === "EEXIST") return false;
      throw error;
    }
  } catch (error) {
    throw describeFsError(`initialize ${what}`, file, error);
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // The initialization error is the one worth reporting.
      }
    }
    if (temp !== undefined) {
      try {
        fs.unlinkSync(temp);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") {
          console.warn(
            `test:changed: warning: could not remove temporary file ${temp}: ${error.message}`,
          );
        }
      }
    }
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

function lockIsStale(lock) {
  if (!lock || lock.readError) return false;
  if (!lock.info || typeof lock.info !== "object") return false;
  if (!Number.isInteger(lock.info.pid) || lock.info.pid <= 0) return false;
  // A live owner always keeps its lock. A crashed run leaves a confirmed dead
  // pid, which can be recovered immediately. Unreadable locks are never
  // reclaimed by age because their owner may still be alive.
  return !processIsAlive(lock.info.pid);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function lockInfo(token) {
  return JSON.stringify({
    pid: process.pid,
    token,
    startedAt: new Date().toISOString(),
  });
}

function releaseOwnedFile(file, token, onWarning, label) {
  try {
    const current = JSON.parse(fs.readFileSync(file, "utf8"));
    if (current?.token === token) fs.unlinkSync(file);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      onWarning(`could not release ${label} ${file}: ${error.message}`);
    }
  }
}

// Serializes stale-lock removal so an observation made before another runner
// replaced the lock can never unlink that runner's replacement. Every file is
// published atomically with its owner metadata, so a conflicting path always
// has an inspectable owner.
function recoverStaleLock({ lockPath, recoveryPath, token, onWarning }) {
  if (!publishFileExclusive(recoveryPath, lockInfo(token), "recovery lock")) {
    const guard = readLockInfo(recoveryPath);
    if (guard && lockIsStale(guard)) {
      const staleToken =
        typeof guard.info?.token === "string" &&
        /^[A-Za-z0-9._-]{1,128}$/.test(guard.info.token)
          ? guard.info.token
          : null;
      if (staleToken) {
        // Cleanup is keyed to the stale guard token and serialized by its own
        // atomic claim. The claim is revalidated after acquisition so a stale
        // observer can never delete a replacement guard.
        const cleanupPath = `${recoveryPath}.cleanup.${staleToken}`;
        const cleanupToken = `${token}-cleanup`;
        if (
          publishFileExclusive(
            cleanupPath,
            lockInfo(cleanupToken),
            "recovery cleanup lock",
          )
        ) {
          try {
            const latest = readLockInfo(recoveryPath);
            if (
              latest &&
              lockIsStale(latest) &&
              latest.info?.token === staleToken
            ) {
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
          } finally {
            releaseOwnedFile(
              cleanupPath,
              cleanupToken,
              onWarning,
              "recovery cleanup lock",
            );
          }
        }
      }
    }
    return false;
  }

  try {
    const latest = readLockInfo(lockPath);
    if (latest && lockIsStale(latest)) {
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
    releaseOwnedFile(recoveryPath, token, onWarning, "recovery lock");
  }
}

// A short-lived local lock around read/merge/write of persistent runner metadata.
// The lock is only held for the metadata update, never while tests run.
export async function withFileLock(lockPath, fn, options = {}) {
  const timeoutMs = options.timeoutMs ?? LOCK_TIMEOUT_MS;
  const onWarning =
    options.onWarning ??
    ((message) => console.warn(`test:changed: warning: ${message}`));
  const token = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const info = lockInfo(token);
  const deadline = Date.now() + timeoutMs;
  const recoveryPath = `${lockPath}.recovery`;

  while (true) {
    if (publishFileExclusive(lockPath, info, "lock")) break;
    const lock = readLockInfo(lockPath);
    if (lock === null) continue;
    if (lockIsStale(lock)) {
      if (recoverStaleLock({ lockPath, recoveryPath, token, onWarning })) {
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
  }

  try {
    return await fn();
  } finally {
    releaseOwnedFile(lockPath, token, onWarning, "lock");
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
