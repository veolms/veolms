import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { hostname } from "node:os";

export interface RunResult {
  code: number | null;
  output: string;
  timedOut: boolean;
}

export interface RunOptions {
  timeoutMs?: number;
  stdin?: string;
  onData?: (text: string) => void;
}

export type SudoMode = "root" | "sudo" | "sudo-password" | "none";

/** Where the tools run commands: the server over SSH, or the server itself. */
export interface Shell {
  readonly target: { host: string; port: number; username: string };
  /** The server's public IP address. */
  remoteIp: string;
  sudo: SudoMode;
  /** True when this program runs on the server itself (no SSH). */
  readonly local?: boolean;
  exec(command: string, options?: RunOptions): Promise<RunResult>;
  execRoot(command: string, options?: RunOptions): Promise<RunResult>;
  close(): void;
}

/** Single-quotes a value for sh. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Runs commands on this server directly, for the installer's "With AI" and
 * settings steps. Inside the helper container (VEOLMS_HOST_SHELL=nsenter) each
 * command enters the server's own namespaces, so it sees the server's files,
 * Docker, firewall and network, not the container's.
 */
export class LocalShell implements Shell {
  readonly local = true;
  readonly target: { host: string; port: number; username: string };
  remoteIp = "";
  sudo: SudoMode = "root";
  private readonly prefix: string[];

  private constructor() {
    const inContainer = process.env.VEOLMS_HOST_SHELL === "nsenter";
    this.prefix = inContainer
      ? ["nsenter", "-t", "1", "-m", "-u", "-i", "-n", "-p", "--", "sh", "-c"]
      : ["sh", "-c"];
    this.target = {
      host: process.env.VEOLMS_SERVER_NAME || hostname(),
      port: 0,
      username: "root",
    };
  }

  static async open(): Promise<LocalShell> {
    const shell = new LocalShell();
    if (
      process.env.VEOLMS_HOST_SHELL !== "nsenter" &&
      typeof process.getuid === "function" &&
      process.getuid() !== 0
    )
      throw new Error(
        "Run this as root (sudo), so it can install and change VeoLMS on this server.",
      );
    if (
      process.env.VEOLMS_HOST_SHELL === "nsenter" &&
      !existsSync("/proc/1/ns/mnt")
    )
      throw new Error("Cannot reach the server from the helper container.");
    shell.remoteIp = await publicIp(shell);
    return shell;
  }

  exec(command: string, options: RunOptions = {}): Promise<RunResult> {
    const timeoutMs = options.timeoutMs ?? 120_000;
    return new Promise((resolve, reject) => {
      const [file, ...args] = this.prefix;
      const child = spawn(file!, [...args, command], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      let output = "";
      let timedOut = false;
      const add = (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        output += text;
        if (output.length > 2_000_000) output = output.slice(-1_000_000);
        options.onData?.(text);
      };
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);
      child.stdout.on("data", add);
      child.stderr.on("data", add);
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code: timedOut ? null : code, output, timedOut });
      });
      child.stdin.on("error", () => {});
      child.stdin.end(options.stdin ?? "");
    });
  }

  execRoot(command: string, options: RunOptions = {}): Promise<RunResult> {
    return this.exec(command, options);
  }

  close(): void {}
}

/** The server's public IPv4 address, for DNS checks. */
async function publicIp(shell: LocalShell): Promise<string> {
  if (process.env.VEOLMS_PUBLIC_IP) return process.env.VEOLMS_PUBLIC_IP;
  try {
    // Cloudflare's trace page names the address a request came from.
    const response = await fetch("https://1.1.1.1/cdn-cgi/trace", {
      signal: AbortSignal.timeout(8_000),
    });
    const ip = (await response.text()).match(/^ip=([0-9.]+)$/m)?.[1];
    if (ip) return ip;
  } catch {
    // Offline or blocked: fall back to the first address of the server.
  }
  const found = await shell.exec("hostname -I 2>/dev/null | awk '{print $1}'", {
    timeoutMs: 10_000,
  });
  return found.output.trim() || "127.0.0.1";
}
