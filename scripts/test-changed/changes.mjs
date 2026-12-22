// Changed files between the base and the working folder, from git.
import { execFileSync } from "node:child_process";
import { toRepoPath } from "./select.mjs";

const git = (cwd, args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

// A file's text at the base commit, or null when it was not there.
export function readAtBase({ cwd, base, path }) {
  try {
    return git(cwd, ["show", `${base}:${path}`]);
  } catch {
    return null;
  }
}

export function getChanges({ cwd, base }) {
  try {
    const from = base ?? git(cwd, ["merge-base", "origin/dev", "HEAD"]).trim();
    git(cwd, ["rev-parse", "--verify", "--quiet", `${from}^{commit}`]);
    const changed = new Map();
    const tokens = git(cwd, ["diff", "--name-status", "-M", "-z", from])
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
    };
  } catch (err) {
    const message =
      String(err.stderr || err.message)
        .trim()
        .split("\n")[0] || "git failed";
    return { base: null, changed: [], error: message };
  }
}
