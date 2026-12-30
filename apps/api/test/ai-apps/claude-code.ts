/** Claude Code without a window (`claude -p`), as one of the AI apps. */
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { AiApp, AppRun } from "./check.ts";

/** What it is given of this shell: its own sign-in, never an API key. */
const PASSED_ON = [
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CONFIG_DIR",
  "HOME",
  "LANG",
  "PATH",
  "USER",
];

interface Usage {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  output_tokens?: number;
}
interface Line {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  num_turns?: number;
  total_cost_usd?: number;
  usage?: Usage;
  message?: { id?: string; usage?: Usage };
  mcp_servers?: { name: string; status: string }[];
}

const tokensOf = (usages: Usage[]) =>
  usages.reduce<NonNullable<AppRun["tokens"]>>(
    (sum, usage) => ({
      input:
        sum.input +
        (usage.input_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0),
      cached: sum.cached + (usage.cache_read_input_tokens ?? 0),
      output: sum.output + (usage.output_tokens ?? 0),
    }),
    { input: 0, cached: 0, output: 0 },
  );

/** Its JSON lines; other things it prints are passed over. */
const linesOf = (out: string): Line[] =>
  out.split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line) as Line];
    } catch {
      return [];
    }
  });

function readRun(out: string, complaint: string): AppRun {
  const lines = linesOf(out);
  const result = lines.findLast((line) => line.type === "result");
  const server = lines
    .find((line) => line.subtype === "init")
    ?.mcp_servers?.find((one) => one.name === "procodrr");
  let error: string | null = null;
  if (server?.status === "failed") error = "it did not reach our server";
  else if (!result)
    error = `it ended without an answer. ${complaint.trim().slice(-500)}`;
  else if (result.is_error || result.subtype !== "success")
    error = `${result.subtype ?? "error"} ${result.result ?? ""}`.trim();
  // One message comes as many lines, each with the tokens of all of it.
  const messages = new Map(
    lines.flatMap(({ type, message }) =>
      type === "assistant" && message?.usage
        ? [[message.id, message.usage] as const]
        : [],
    ),
  );
  return {
    reply: result?.result ?? "",
    tokens: tokensOf(result?.usage ? [result.usage] : [...messages.values()]),
    costUsd: result?.total_cost_usd ?? null,
    turns: result?.num_turns ?? null,
    error,
  };
}

export const claudeCode =
  ({
    model,
    maxUsd,
    program = "claude",
  }: {
    model: string;
    /** One task stops here. */
    maxUsd: number;
    program?: string;
  }) =>
  /** Without our server's address it has no tools at all: a judge. */
  async ({
    ask,
    url,
    key,
    signal,
  }: Pick<Parameters<AiApp>[0], "ask" | "signal"> &
    Partial<Parameters<AiApp>[0]>): Promise<AppRun> => {
    // An empty folder: no project's own instructions around it.
    const folder = await mkdtemp(path.join(tmpdir(), "ai-app-"));
    try {
      const servers = path.join(folder, "servers.json");
      await writeFile(
        servers,
        JSON.stringify({
          mcpServers: {
            procodrr: {
              type: "http",
              url,
              headers: { Authorization: "Bearer ${PROCODRR_KEY}" },
            },
          },
        }),
      );
      const child = spawn(
        program,
        [
          "-p",
          ...["--output-format", "stream-json", "--verbose"],
          ...(url
            ? ["--mcp-config", servers, "--allowedTools", "mcp__procodrr"]
            : []),
          // Our tools and nothing else: no shell, no files, no web.
          ...["--strict-mcp-config", "--tools", ""],
          ...["--permission-mode", "dontAsk", "--setting-sources", ""],
          "--no-session-persistence",
          ...["--model", model, "--max-budget-usd", String(maxUsd)],
        ],
        {
          cwd: folder,
          env: {
            ...Object.fromEntries(
              PASSED_ON.map((name) => [name, process.env[name]]),
            ),
            PROCODRR_KEY: key,
          },
        },
      );
      // Not a polite stop: one that went on would go on spending.
      signal.addEventListener("abort", () => child.kill("SIGKILL"));
      let out = "";
      let complaint = "";
      child.stdout.setEncoding("utf8").on("data", (part) => (out += part));
      child.stderr
        .setEncoding("utf8")
        .on("data", (part) => (complaint += part));
      // It may end before it has read the task.
      child.stdin.on("error", () => {});
      child.stdin.end(ask);
      await new Promise((ended, failed) =>
        child.on("error", failed).on("close", ended),
      );
      return readRun(out, complaint);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };
