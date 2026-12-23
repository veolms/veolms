// Changed files between the base and the working folder, from git.
import { execFileSync } from "node:child_process";
import { toRepoPath } from "./select.mjs";

// Large generated or lockfile changes can produce long git listings; cap the
// captured output so a pathological repository fails with an actionable error
// instead of exhausting memory.
const MAX_GIT_OUTPUT = 64 * 1024 * 1024;

const git = (cwd, args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: MAX_GIT_OUTPUT,
    windowsHide: true,
  });

// Git errors can echo remote URLs containing credentials; never print those.
function redactGitError(message) {
  return message
    .replace(/\/\/[^/\s@]+@/g, "//[redacted]@")
    .replace(
      /([?&](?:token|access_token|auth|key|password)=)[^&\s]+/gi,
      "$1[redacted]",
    );
}

function gitFailure(err) {
  if (err?.code === "ENOENT") {
    return {
      kind: "git-unavailable",
      message:
        "git executable not found. Install git and make sure it is on PATH.",
    };
  }
  if (err?.code === "ENOBUFS") {
    return {
      kind: "git-unavailable",
      message: `git output exceeded ${Math.round(MAX_GIT_OUTPUT / (1024 * 1024))} MiB. Narrow the change or raise the limit.`,
    };
  }
  const raw = String(err?.stderr || err?.message || "")
    .trim()
    .split("\n")[0]
    .trim();
  const message = redactGitError(raw || "git failed");
  const kind = /not a git repository/i.test(message)
    ? "git-unavailable"
    : "git";
  return { kind, message };
}

// A file's text at the base commit, or null when it was not there.
export function readAtBase({ cwd, base, path }) {
  if (!base || String(base).startsWith("-")) return null;
  try {
    return git(cwd, ["show", `${base}:${path}`]);
  } catch {
    return null;
  }
}

// The full repository inventory (tracked + untracked, respecting ignore rules),
// reused by test discovery instead of spawning a second git process.
export function listRepoFiles(cwd) {
  try {
    return git(cwd, [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
    ])
      .split("\0")
      .filter(Boolean)
      .map(toRepoPath);
  } catch (err) {
    const failure = gitFailure(err);
    const error = new Error(failure.message, { cause: err });
    error.kind = failure.kind;
    throw error;
  }
}

export function getChanges({ cwd, base, includeFiles = false }) {
  let files = [];
  let filesFailure = null;
  if (includeFiles) {
    try {
      files = listRepoFiles(cwd);
    } catch (err) {
      filesFailure = err;
    }
  }
  try {
    if (filesFailure) throw filesFailure;
    const from = base ?? git(cwd, ["merge-base", "origin/dev", "HEAD"]).trim();
    if (!from || from.startsWith("-")) {
      throw new Error(`Invalid git base revision "${from}".`);
    }
    const changed = new Map();
    const tokens = git(cwd, ["diff", "--name-status", "-M", "-z", from, "--"])
      .split("\0")
      .filter(Boolean);
    for (let i = 0; i < tokens.length;) {
      const status = tokens[i++];
      if (status.startsWith("R") || status.startsWith("C")) {
        const [oldPath, newPath] = [tokens[i++], tokens[i++]];
        if (status.startsWith("R")) changed.set(toRepoPath(oldPath), "D");
        changed.set(toRepoPath(newPath), "A");
      } else {
        changed.set(toRepoPath(tokens[i++]), status[0]);
      }
    }
    for (const file of git(cwd, [
      "ls-files",
      "--others",
      "--exclude-standard",
      "-z",
    ]).split("\0")) {
      if (file) changed.set(toRepoPath(file), "A");
    }
    return {
      base: from,
      changed: [...changed].map(([path, status]) => ({ path, status })),
      error: null,
      errorKind: null,
      ...(includeFiles ? { files } : {}),
    };
  } catch (err) {
    const failure = gitFailure(err);
    // Failing to list the repository inventory is fatal for test discovery:
    // running an empty "all tests" set would silently skip coverage.
    if (includeFiles && filesFailure) failure.kind = "git-unavailable";
    return {
      base: null,
      changed: [],
      error: failure.message,
      errorKind: failure.kind,
      ...(includeFiles ? { files } : {}),
    };
  }
}
