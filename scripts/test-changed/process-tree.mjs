// Platform-aware process-tree inspection and termination.
// Unix/macOS use process groups and inspected descendants; Windows resolves
// system tools directly and never relies on POSIX signals.
import { spawnSync } from "node:child_process";
import path from "node:path";

export const IS_WINDOWS = process.platform === "win32";
export const IS_MACOS = process.platform === "darwin";
const MAX_TOOL_OUTPUT = 16 * 1024 * 1024;
const warned = new Set();

function warnOnce(key, message) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message);
}

function spawnTool(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: MAX_TOOL_OUTPUT,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
}

const WINDOWS_TOOL_PATHS = {
  powershell: [
    ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"],
    ["System32", "powershell.exe"],
  ],
  taskkill: [["System32", "taskkill.exe"]],
};

function resolveSystemTool(name, args, options) {
  if (!IS_WINDOWS) return spawnTool(name, args, options);
  const systemRoot = process.env.SystemRoot || process.env.windir;
  const base = name.toLowerCase();
  const exe = base.endsWith(".exe") ? name : `${name}.exe`;
  const candidates = WINDOWS_TOOL_PATHS[base] ?? [[path.join("System32", exe)]];
  if (systemRoot) {
    for (const parts of candidates) {
      const full = path.join(systemRoot, ...parts);
      const result = spawnTool(full, args, options);
      if (!result.error) return result;
    }
  }
  return spawnTool(exe, args, options);
}

function parsePosixProcessList(stdout) {
  const processes = [];
  for (const line of String(stdout ?? "").split("\n")) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);
    if (!match) continue;
    const [, pid, ppid, pgid, stat, started] = match;
    if (stat.startsWith("Z")) continue;
    processes.push({
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      started,
    });
  }
  return processes;
}

function parsePosixProcessListWithoutPgid(stdout) {
  const processes = [];
  for (const line of String(stdout ?? "").split("\n")) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);
    if (!match) continue;
    const [, pid, ppid, stat, started] = match;
    if (stat.startsWith("Z")) continue;
    processes.push({
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: null,
      started,
    });
  }
  return processes;
}

// BSD/macOS ps needs -axo to include every process, including detached ones;
// Linux procps accepts -eo. Both use explicit safe argv entries (no shell).
const psAllFlag = IS_MACOS ? "-axo" : "-eo";

function listPosixProcesses() {
  const withGroup = spawnTool("ps", [
    psAllFlag,
    "pid=,ppid=,pgid=,stat=,lstart=",
  ]);
  if (!withGroup.error && withGroup.status === 0) {
    return parsePosixProcessList(withGroup.stdout);
  }
  const fallback = spawnTool("ps", [psAllFlag, "pid=,ppid=,stat=,lstart="]);
  if (!fallback.error && fallback.status === 0) {
    return parsePosixProcessListWithoutPgid(fallback.stdout);
  }
  const error =
    fallback.error ??
    withGroup.error ??
    new Error(
      String(fallback.stderr || withGroup.stderr || "ps failed").trim(),
    );
  warnOnce(
    "ps-unavailable",
    `test:changed could not list processes with ps: ${error.message}. Process-tree cleanup will be limited.`,
  );
  return [];
}

function parseWindowsProcessList(stdout) {
  if (!stdout || !String(stdout).trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list
    .map((entry) => ({
      pid: Number(entry.ProcessId),
      ppid: Number(entry.ParentProcessId),
      pgid: null,
      started: String(entry.CreationDate ?? ""),
    }))
    .filter((entry) => Number.isInteger(entry.pid) && entry.pid > 0);
}

function listWindowsProcesses() {
  const script =
    "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CreationDate | ConvertTo-Json -Compress";
  const result = resolveSystemTool("powershell", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    script,
  ]);
  if (!result.error && result.status === 0) {
    return parseWindowsProcessList(result.stdout);
  }
  const error =
    result.error ??
    new Error(String(result.stderr || "powershell failed").trim());
  warnOnce(
    "windows-process-list",
    `test:changed could not inspect Windows processes: ${error.message}. Falling back to taskkill process-tree cleanup.`,
  );
  return [];
}

export function listProcesses() {
  return IS_WINDOWS ? listWindowsProcesses() : listPosixProcesses();
}

// Builds the parent map once so walking a large process table stays linear.
export function descendants(pid, processes = listProcesses()) {
  const children = new Map();
  for (const processInfo of processes) {
    if (!children.has(processInfo.ppid)) children.set(processInfo.ppid, []);
    children.get(processInfo.ppid).push(processInfo);
  }
  const found = [];
  const queue = [pid];
  let head = 0;
  while (head < queue.length) {
    const parent = queue[head++];
    for (const child of children.get(parent) ?? []) {
      found.push(child);
      queue.push(child.pid);
    }
  }
  return found;
}

// Captures descendants and, on Unix, every process still in the child's own
// process group (detached descendants keep their own group and are in the tree).
export function processTreeSnapshot(pid, processes = listProcesses()) {
  const leader = processes.find((entry) => entry.pid === pid) ?? null;
  const members = new Map();
  for (const entry of descendants(pid, processes))
    members.set(entry.pid, entry);
  if (!IS_WINDOWS) {
    for (const entry of processes) {
      if (entry.pgid === pid && entry.pid !== pid) {
        if (!members.has(entry.pid)) members.set(entry.pid, entry);
      }
    }
  }
  return { leader, members: [...members.values()] };
}

export function signalProcess(pid, signalName) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (IS_WINDOWS) {
    return killWithTaskkill(pid, { force: signalName === "SIGKILL" });
  }
  try {
    process.kill(pid, signalName);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    if (error?.code !== "EPERM") {
      warnOnce(
        `signal-${error?.code ?? "error"}`,
        `test:changed could not signal process ${pid}: ${error.message}`,
      );
    }
    return false;
  }
}

export function signalProcessGroup(pid, signalName) {
  if (IS_WINDOWS) {
    return killWithTaskkill(pid, { force: signalName === "SIGKILL" });
  }
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(-pid, signalName);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    if (error?.code !== "EPERM") {
      warnOnce(
        `group-signal-${error?.code ?? "error"}`,
        `test:changed could not signal process group ${pid}: ${error.message}`,
      );
    }
    return false;
  }
}

function killWithTaskkill(pid, { force = false } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const args = ["/pid", String(pid), "/T"];
  if (force) args.push("/F");
  const result = resolveSystemTool("taskkill", args);
  // 128 means the process was already gone; a missing taskkill is reported once.
  if (result.error) {
    warnOnce(
      "taskkill-unavailable",
      `test:changed could not run taskkill for process ${pid}: ${result.error.message}`,
    );
    return false;
  }
  if (result.status === 0) return true;
  if (result.status === 128) return false;
  const message = String(result.stderr || result.stdout || "").trim();
  if (message && /not found|no running instance/i.test(message)) return false;
  warnOnce(
    `taskkill-${result.status}`,
    `test:changed taskkill for process ${pid} exited with ${result.status}${message ? `: ${message}` : ""}`,
  );
  return false;
}

export function gracefulKillProcessTree(pid) {
  if (IS_WINDOWS) return killWithTaskkill(pid, { force: false });
  return signalProcessGroup(pid, "SIGINT");
}

export function forceKillProcessTree(pid) {
  return IS_WINDOWS
    ? killWithTaskkill(pid, { force: true })
    : signalProcessGroup(pid, "SIGKILL");
}

export function processStillAlive(processed, processes = listProcesses()) {
  if (!processed || !Number.isInteger(processed.pid) || processed.pid <= 0) {
    return false;
  }
  if (IS_WINDOWS) {
    return processes.some(
      (current) =>
        current.pid === processed.pid &&
        (!processed.started ||
          !current.started ||
          current.started === processed.started),
    );
  }
  return processes.some(
    (current) =>
      current.pid === processed.pid && current.started === processed.started,
  );
}
