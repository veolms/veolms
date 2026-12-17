import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import ssh2, {
  type AnyAuthMethod,
  type Client as SshClient,
  type ParsedKey,
} from "ssh2";
import {
  shellQuote,
  type RunResult,
  type Shell,
  type SudoMode,
} from "./shell.ts";

export { shellQuote, type RunResult };

// ssh2 is CommonJS: take its parts from the default export.
const { Client, utils } = ssh2;

export interface SshTarget {
  host: string;
  port: number;
  username: string;
  /** Path to a private key. Without it: ssh-agent, then ~/.ssh/id_*. */
  keyPath?: string;
  password?: string;
}

const KNOWN_HOSTS = join(homedir(), ".veolms-deploy", "known_hosts.json");

function windowsAgentPipe(): string | undefined {
  const pipe = "\\\\.\\pipe\\openssh-ssh-agent";
  return process.platform === "win32" && existsSync(pipe) ? pipe : undefined;
}

function loadKeys(target: SshTarget): ParsedKey[] {
  const paths = target.keyPath
    ? [target.keyPath]
    : ["id_ed25519", "id_ecdsa", "id_rsa"].map((name) =>
        join(homedir(), ".ssh", name),
      );
  const keys: ParsedKey[] = [];
  for (const path of paths) {
    if (!existsSync(path)) {
      if (target.keyPath) throw new Error(`No key file at ${path}.`);
      continue;
    }
    const parsed = utils.parseKey(readFileSync(path));
    // Keys locked with a passphrase need ssh-agent (ssh-add) instead.
    if (parsed instanceof Error) {
      if (target.keyPath)
        throw new Error(
          `Could not read the key ${path}: ${parsed.message}. If it has a passphrase, run ssh-add ${path} and try again.`,
        );
      continue;
    }
    keys.push(Array.isArray(parsed) ? parsed[0]! : parsed);
  }
  return keys;
}

function readKnownHosts(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(KNOWN_HOSTS, "utf8")) as Record<
      string,
      string
    >;
  } catch {
    return {};
  }
}

/** One SSH connection to the creator's server. */
export class Ssh implements Shell {
  readonly target: SshTarget;
  /** The IP address the connection reached. */
  remoteIp = "";
  /** The server's key fingerprint, "SHA256:…". */
  fingerprint = "";
  /** True when this computer had not seen the server before. */
  firstVisit = false;
  sudo: SudoMode = "none";
  private client: SshClient | null = null;

  private constructor(target: SshTarget) {
    this.target = target;
  }

  static async connect(target: SshTarget): Promise<Ssh> {
    const ssh = new Ssh(target);
    await ssh.open();
    await ssh.detectSudo();
    return ssh;
  }

  private open(): Promise<void> {
    const { host, port, username, password } = this.target;
    const keys = loadKeys(this.target);
    const agent = process.env.SSH_AUTH_SOCK || windowsAgentPipe();
    const methods: AnyAuthMethod[] = [];
    if (agent) methods.push({ type: "agent", username, agent });
    for (const key of keys) methods.push({ type: "publickey", username, key });
    if (password) {
      methods.push({ type: "password", username, password });
      methods.push({
        type: "keyboard-interactive",
        username,
        prompt: (
          _name: string,
          _instructions: string,
          _lang: string,
          prompts: unknown[],
          finish: (answers: string[]) => void,
        ) => finish(prompts.map(() => password)),
      });
    }
    if (methods.length === 0)
      return Promise.reject(
        new Error(
          "No SSH key found in ~/.ssh and no password given. Add a key with ssh-keygen, or give the server password.",
        ),
      );

    const known = readKnownHosts();
    const id = `${host}:${port}`;
    let keyChanged = false;

    return new Promise((resolve, reject) => {
      const client = new Client();
      client
        .on("ready", () => {
          this.client = client;
          const socket = (
            client as unknown as { _sock?: { remoteAddress?: string } }
          )._sock;
          this.remoteIp = (socket?.remoteAddress ?? host).replace(
            /^::ffff:/,
            "",
          );
          if (this.firstVisit) {
            mkdirSync(join(homedir(), ".veolms-deploy"), { recursive: true });
            writeFileSync(
              KNOWN_HOSTS,
              JSON.stringify({ ...known, [id]: this.fingerprint }, null, 2),
            );
          }
          resolve();
        })
        .on("error", (error: Error & { level?: string }) => {
          if (keyChanged)
            return reject(
              new Error(
                `${host} is not the server this computer connected to before (its identity changed). ` +
                  `If you rebuilt or replaced the server, remove "${id}" from ${KNOWN_HOSTS} and try again. Otherwise stop: someone may be in between.`,
              ),
            );
          if (error.level === "client-authentication")
            return reject(
              new Error(
                `The server refused the login for "${username}". Check the user name and password, or that your SSH key is on the server.`,
              ),
            );
          if (error.level === "client-timeout")
            return reject(
              new Error(
                `No answer from ${host}:${port}. Check the IP address, and that SSH (port ${port}) is open.`,
              ),
            );
          reject(
            new Error(`Could not connect to ${host}:${port}: ${error.message}`),
          );
        });

      client.connect({
        host,
        port,
        username,
        readyTimeout: 20_000,
        keepaliveInterval: 15_000,
        hostVerifier: (key: Buffer) => {
          this.fingerprint = `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
          const seen = known[id];
          if (!seen) {
            this.firstVisit = true;
            return true;
          }
          keyChanged = seen !== this.fingerprint;
          return !keyChanged;
        },
        authHandler: methods,
      });
    });
  }

  private async detectSudo(): Promise<void> {
    const id = await this.exec("id -u", { timeoutMs: 15_000 });
    if (id.output.trim() === "0") {
      this.sudo = "root";
      return;
    }
    const passwordless = await this.exec("sudo -n true", { timeoutMs: 15_000 });
    if (passwordless.code === 0) {
      this.sudo = "sudo";
      return;
    }
    if (this.target.password) {
      const withPassword = await this.exec("sudo -S -p '' true", {
        timeoutMs: 15_000,
        stdin: `${this.target.password}\n`,
      });
      if (withPassword.code === 0) this.sudo = "sudo-password";
    }
  }

  /** Runs a command as the login user. */
  exec(
    command: string,
    options: {
      timeoutMs?: number;
      stdin?: string;
      onData?: (text: string) => void;
    } = {},
  ): Promise<RunResult> {
    const client = this.client;
    if (!client) return Promise.reject(new Error("Not connected."));
    const timeoutMs = options.timeoutMs ?? 120_000;
    return new Promise((resolve, reject) => {
      client.exec(command, (error, stream) => {
        if (error) return reject(error);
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
          stream.signal("KILL");
          stream.close();
        }, timeoutMs);
        stream.on("data", add);
        stream.stderr.on("data", add);
        stream.on("close", (code: number | null) => {
          clearTimeout(timer);
          resolve({ code: timedOut ? null : code, output, timedOut });
        });
        if (options.stdin !== undefined) stream.end(options.stdin);
        else stream.end();
      });
    });
  }

  /** Runs a command as root (directly, or through sudo). */
  execRoot(
    command: string,
    options: {
      timeoutMs?: number;
      stdin?: string;
      onData?: (text: string) => void;
    } = {},
  ): Promise<RunResult> {
    switch (this.sudo) {
      case "root":
        return this.exec(command, options);
      case "sudo":
        return this.exec(`sudo -n sh -c ${shellQuote(command)}`, options);
      case "sudo-password":
        return this.exec(`sudo -S -p '' sh -c ${shellQuote(command)}`, {
          ...options,
          // sudo reads the first line; the rest is the command's own input.
          stdin: `${this.target.password}\n${options.stdin ?? ""}`,
        });
      case "none":
        return Promise.reject(
          new Error(
            `"${this.target.username}" cannot run commands as root on this server. Log in as root, or give this user sudo rights.`,
          ),
        );
    }
  }

  close(): void {
    this.client?.end();
    this.client = null;
  }
}
