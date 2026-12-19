import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import pkg from "../package.json" with { type: "json" };
import {
  createModel,
  PROVIDERS,
  providerFromKey,
  type ProviderName,
} from "./agent/model.ts";
import { firstMessage, SYSTEM_PROMPT } from "./agent/prompt.ts";
import { runAgent } from "./agent/run.ts";
import {
  checkValue,
  FEATURES,
  type Feature,
  type FeatureId,
  type MenuOption,
} from "./settings.ts";
import { redact } from "./redact.ts";
import { LocalShell, type Shell } from "./shell.ts";
import { Ssh } from "./ssh.ts";
import {
  DEFAULT_INSTALL_COMMAND,
  DEPLOY_TOOLS,
  runTool,
  toolJsonSchema,
  type DeployContext,
} from "./tools.ts";

const HELP = `Set up VeoLMS on your own server with AI.

  npx veolms-deploy          Our AI agent: asks for your server, domain and AI key
  npx veolms-deploy mcp      MCP server for Claude, Codex, Cursor, Gemini CLI and other AI apps
  npx veolms-deploy settings <email|google_sign_in|storage|payments|cloudflare_dns> --host <ip>
                             Add or change one feature's keys, without AI

Options (all optional; you are asked for anything missing):
  --host <ip>          The server's IP address
  --user <name>        SSH user (default root)
  --port <n>           SSH port (default 22)
  --key <path>         SSH private key (default: ssh-agent, then ~/.ssh/id_*)
  --domain <domain>    Academy address, like learn.example.com
  --name <text>        Academy name
  --version <v>        VeoLMS release (default: newest)
  --with <list>        Also set up: email, google_sign_in, storage, payments (comma-separated)
  --provider <name>    claude, openai, gemini or grok (default: from the key)
  --model <id>         A different model of that provider
  --workspace <id>     Claude workspace ID (wrkspc_…), for keys not tied to one workspace
  --yes                Do not ask before starting
  --trust              Let the AI run any command without asking each time

Your AI key can also come from ANTHROPIC_API_KEY, OPENAI_API_KEY,
GEMINI_API_KEY or XAI_API_KEY, and the server password from
VEOLMS_SSH_PASSWORD. Nothing is sent to VeoLMS: the key goes only to your
AI provider, and the password only to your server.

Guide: https://veolms.org/docs/self-host/ai`;

const tty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
const color = (code: string) => (text: string) =>
  tty ? `\u001b[${code}m${text}\u001b[0m` : text;
const bold = color("1");
const dim = color("2");
const green = color("32");
const cyan = color("36");

async function ask(question: string, fallback?: string): Promise<string> {
  if (!process.stdin.isTTY) {
    if (fallback !== undefined) return fallback;
    throw new Error(
      `${question}: missing, and there is no terminal to ask in. Pass it as an option (see --help).`,
    );
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (
      await rl.question(
        `${bold("?")} ${question}${fallback ? dim(` (${fallback})`) : ""}: `,
      )
    ).trim();
    return answer || fallback || "";
  } finally {
    rl.close();
  }
}

/** Reads a secret without showing it. */
function askHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY)
    return Promise.reject(
      new Error(`${question}: missing, and there is no terminal to ask in.`),
    );
  process.stdout.write(`${bold("?")} ${question} ${dim("(hidden)")}: `);
  const stdin = process.stdin;
  return new Promise((resolve) => {
    let value = "";
    const finish = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      process.stdout.write("\n");
      resolve(value.trim());
    };
    const onData = (raw: string) => {
      // Terminals wrap pasted text in ESC[200~ … ESC[201~ (bracketed paste).
      const chunk = raw.replace(/\u001b\[20[01]~/g, "");
      for (const char of chunk) {
        // An Enter with nothing typed yet is often a paste that did not land.
        if ((char === "\r" || char === "\n") && value) return finish();
        if (char === "\r" || char === "\n") continue;
        if (char === "\u0003") {
          process.stdout.write("\n");
          process.exit(130);
        }
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else if (char >= " ") value += char;
      }
    };
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function confirm(question: string, yes: boolean): Promise<boolean> {
  if (yes) return true;
  // No terminal to ask in: the answer is no (pass --yes or --trust instead).
  if (!process.stdin.isTTY) return false;
  const answer = (await ask(`${question} [Y/n]`, "y")).toLowerCase();
  return answer === "" || answer === "y" || answer === "yes";
}

async function pickAi(values: { provider?: string; model?: string }) {
  let provider = values.provider as ProviderName | undefined;
  if (provider && !(provider in PROVIDERS))
    throw new Error(
      `Unknown provider "${provider}". Use claude, openai, gemini or grok.`,
    );
  let apiKey: string | undefined;
  if (provider) apiKey = process.env[PROVIDERS[provider].envKey];
  else {
    for (const name of Object.keys(PROVIDERS) as ProviderName[]) {
      const key = process.env[PROVIDERS[name].envKey];
      if (key) {
        provider = name;
        apiKey = key;
        break;
      }
    }
  }
  if (!apiKey) {
    console.log(
      dim(
        "  Works with a Claude, OpenAI (ChatGPT), Gemini or Grok API key. It stays on this computer.",
      ),
    );
    console.log(
      dim(
        "  Paste with right-click or Ctrl+Shift+V if Ctrl+V does nothing, then press Enter.",
      ),
    );
    apiKey = await askHidden("Your AI API key");
    if (!apiKey) throw new Error("An AI API key is needed.");
    const guessed = providerFromKey(apiKey);
    provider ??=
      guessed ??
      ((
        await ask("Which AI is this key for? claude, openai, gemini or grok")
      ).toLowerCase() as ProviderName);
    if (!(provider in PROVIDERS))
      throw new Error(`Unknown provider "${provider}".`);
  }
  return { provider: provider!, apiKey, model: values.model };
}

async function connectFromCli(values: {
  host?: string;
  user?: string;
  port?: string;
  key?: string;
}) {
  const host = values.host || (await ask("Server IP address"));
  if (!host) throw new Error("The server's IP address is needed.");
  const username = values.user || "root";
  const port = Number(values.port || 22);
  let password = process.env.VEOLMS_SSH_PASSWORD || undefined;
  const target = { host, port, username, keyPath: values.key, password };
  process.stdout.write(dim(`  Connecting to ${username}@${host}…\n`));
  try {
    return await Ssh.connect(target);
  } catch (error) {
    const message = (error as Error).message;
    // No key worked and no password yet: ask for it once.
    if (password || !/refused the login|No SSH key/.test(message)) throw error;
    console.log(dim(`  ${message}`));
    password = await askHidden(`Password for ${username}@${host}`);
    return Ssh.connect({ ...target, password });
  }
}

/** Asks the creator for one feature's keys, with the steps to get them. */
async function promptFeature(
  feature: Feature,
  domain: string,
): Promise<Record<string, string> | null> {
  if (!process.stdin.isTTY) return null;
  const menu = feature.menu;
  if (menu) {
    // A plain numbered choice, nothing else on screen.
    console.log(`\n  ${bold(menu.title)}\n`);
    menu.options.forEach((option, index) =>
      console.log(
        `    ${index + 1}  ${option.label}${option.recommended ? ` ${green("(recommended)")}` : ""}${option.soon ? ` ${dim(`(${option.soon})`)}` : ""}`,
      ),
    );
    console.log("");
    let chosen: MenuOption | undefined;
    while (!chosen) {
      const pick = (
        await ask(
          `Choose 1-${menu.options.length} (or type skip)`,
          String(menu.default),
        )
      ).toLowerCase();
      if (["skip", "s", "n", "no"].includes(pick)) return null;
      const option = menu.options[Number(pick) - 1];
      if (!option) console.log(dim("  Type a number from the list."));
      else if (option.soon)
        console.log(dim(`  ${option.label} is ${option.soon}. Pick another.`));
      else chosen = option;
    }
    if (chosen.id !== feature.id)
      return promptFeature(FEATURES[chosen.id], domain);
  }
  if (feature.brief) {
    if (!menu) console.log(`\n  ${bold(feature.title)}`);
    console.log(dim(`${menu ? "\n" : ""}  ${feature.brief}`));
  } else {
    console.log(`\n  ${bold(feature.title)}  ${dim(feature.why)}`);
    for (const step of feature.steps(domain))
      console.log(
        step.startsWith("  ") ? dim(`    ${step.trim()}`) : `  • ${step}`,
      );
    console.log(dim(`  Guide: ${feature.guide}`));
    if (!menu) {
      const go = (
        await ask("Press Enter when you have them, or type skip", "")
      ).toLowerCase();
      if (["skip", "s", "n", "no"].includes(go)) return null;
    }
  }
  const values: Record<string, string> = {};
  for (const field of feature.fields) {
    for (let tries = 1; ; tries++) {
      if (field.hint) console.log(dim(`  ${field.hint}`));
      const value = field.secret
        ? await askHidden(field.label)
        : await ask(field.label, field.defaultValue?.(domain) ?? "");
      const problem = checkValue(field, value);
      if (!problem) {
        if (value) values[field.key] = value;
        break;
      }
      console.log(`  ${problem}`);
      if (tries >= 3) return null;
    }
  }
  return values;
}

function cliContext(ssh: Shell, values: { trust?: boolean }): DeployContext {
  const where = `--host ${ssh.target.host}${ssh.target.username !== "root" ? ` --user ${ssh.target.username}` : ""}${ssh.target.port !== 22 ? ` --port ${ssh.target.port}` : ""}`;
  return {
    async connect({ host, user, port }) {
      // On the server itself there is only this one machine.
      if (ssh.local) return ssh;
      if (
        host !== ssh.target.host ||
        user !== ssh.target.username ||
        port !== ssh.target.port
      )
        throw new Error(
          `This session is connected to ${ssh.target.username}@${ssh.target.host}:${ssh.target.port} only.`,
        );
      return ssh;
    },
    current: () => ssh,
    showSetupLink(link) {
      console.log(
        `\n${green(bold("  Your academy is online."))} Open this link to create your administrator account (it works once):\n\n    ${bold(cyan(link))}\n`,
      );
      return true;
    },
    showPrivately(title, lines) {
      console.log(`\n  ${bold(title)} ${dim("(shown only to you)")}`);
      for (const line of lines) console.log(`    ${cyan(line)}`);
      console.log("");
      return true;
    },
    collectSettings: promptFeature,
    settingsCommand: (feature) =>
      ssh.local
        ? `cd /opt/veolms && ./veolms settings ${feature}`
        : `npx veolms-deploy settings ${feature} ${where}`,
    approveCommand: values.trust
      ? undefined
      : async (command, why) => {
          console.log(
            `\n  ${bold("The AI wants to run:")} ${cyan(command)}\n  ${dim(why)}`,
          );
          return confirm("Allow it?", false);
        },
    installCommand:
      process.env.VEOLMS_INSTALL_COMMAND || DEFAULT_INSTALL_COMMAND,
  };
}

// Reached from another feature's menu, not listed on their own.
const DERIVED: FeatureId[] = ["storage_own", "email_ses", "email_resend"];

const EXTRAS: Array<[string, FeatureId, string]> = [
  ["1", "email", "Email (sign-in codes)"],
  ["2", "google_sign_in", "Sign in with Google"],
  ["3", "storage", "Video and file storage (VeoLMS Media recommended)"],
  ["4", "payments", "Razorpay payments"],
];

async function pickExtras(
  given: string | undefined,
  intro = "After installing, the AI can also set up (you will be asked only for the keys):",
): Promise<FeatureId[]> {
  if (given !== undefined)
    return given
      .split(",")
      .map((item) => item.trim())
      .filter(
        (item): item is FeatureId =>
          item in FEATURES && item !== "cloudflare_dns",
      );
  if (!process.stdin.isTTY) return [];
  console.log(`\n  ${intro}`);
  for (const [number, , label] of EXTRAS)
    console.log(`    ${number}  ${label}`);
  const answer = await ask(
    "Which ones? Numbers separated by commas, 0 for none",
    "1",
  );
  const picked = answer.split(/[\s,]+/).filter(Boolean);
  return EXTRAS.filter(([number]) => picked.includes(number)).map(
    ([, id]) => id,
  );
}

// The 1-or-2 choice (VeoLMS Media or your own storage) is asked by promptFeature.
function pickStorage(): FeatureId[] {
  return process.stdin.isTTY ? ["storage"] : [];
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      host: { type: "string" },
      user: { type: "string" },
      port: { type: "string" },
      key: { type: "string" },
      domain: { type: "string" },
      name: { type: "string" },
      version: { type: "string" },
      provider: { type: "string" },
      model: { type: "string" },
      workspace: { type: "string" },
      with: { type: "string" },
      fix: { type: "boolean", default: false },
      yes: { type: "boolean", default: false },
      trust: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      "show-version": { type: "boolean", short: "v", default: false },
    },
  });

  if (values.help) return console.log(HELP);
  if (values["show-version"]) return console.log(pkg.version);
  if (positionals[0] === "mcp")
    return (await import("./mcp.ts")).serveMcp(pkg.version);
  if (positionals[0] === "settings") {
    const feature = positionals[1] as FeatureId;
    if (!(feature in FEATURES))
      throw new Error(`Say which: ${Object.keys(FEATURES).join(", ")}.`);
    const ssh = await connectFromCli(values);
    try {
      const domain =
        feature === "cloudflare_dns"
          ? values.domain ||
            (await ask("Academy address (like learn.example.com)"))
          : undefined;
      const result = await runTool(
        cliContext(ssh, values),
        "configure_feature",
        { feature, domain },
      );
      console.log(`\n${forPerson(result.output).replace(/^/gm, "  ")}\n`);
      if (result.isError) process.exitCode = 1;
    } finally {
      ssh.close();
    }
    return;
  }
  if (positionals[0] === "server")
    return serverMain(positionals.slice(1), values);
  if (positionals.length > 0)
    throw new Error(`Unknown command "${positionals[0]}". See --help.`);

  console.log(
    `\n${bold("VeoLMS Deploy")} ${dim(`v${pkg.version}`)}  ${dim("Your AI sets up VeoLMS on your server.")}\n`,
  );
  const ai = await pickAi(values);
  const ssh = await connectFromCli(values);
  console.log(
    green(
      `  ✓ Connected to ${ssh.target.host}${ssh.firstVisit ? dim(` (new server, fingerprint ${ssh.fingerprint})`) : ""}`,
    ),
  );
  try {
    const domain =
      values.domain || (await ask("Academy address (like learn.example.com)"));
    if (!domain) throw new Error("The academy address is needed.");
    const academyName =
      values.name || (await ask("Academy name", "My Academy"));
    const extras = await pickExtras(values.with);
    await runWithAi(ssh, ai, { domain, academyName, extras }, values);
  } finally {
    ssh.close();
  }
}

type CliValues = {
  trust?: boolean;
  yes?: boolean;
  workspace?: string;
  version?: string;
  with?: string;
  domain?: string;
  name?: string;
  fix?: boolean;
  provider?: string;
  model?: string;
};

/** Lets the AI set up (or repair) VeoLMS through the given shell. */
async function runWithAi(
  shell: Shell,
  ai: { provider: ProviderName; apiKey: string; model?: string },
  details: {
    domain: string;
    academyName: string;
    extras: FeatureId[];
    failedLog?: string;
  },
  values: CliValues,
): Promise<void> {
  let workspaceId =
    values.workspace || process.env.ANTHROPIC_WORKSPACE_ID || undefined;
  const makeModel = () =>
    createModel({
      provider: ai.provider,
      apiKey: ai.apiKey,
      model: ai.model,
      workspaceId,
      system: SYSTEM_PROMPT,
      tools: DEPLOY_TOOLS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: toolJsonSchema(tool),
      })),
    });
  let model = await makeModel();

  const extrasLine =
    details.extras.map((id) => FEATURES[id].title).join(", ") || "nothing else";
  const server = shell.local
    ? `this server (${shell.target.host})`
    : `${shell.target.username}@${shell.target.host}`;
  console.log(
    `\n  Server   ${server}\n  Address  https://${details.domain}\n  Name     ${details.academyName}\n  Also     ${extrasLine}\n  AI       ${model.label}\n`,
  );
  const question = details.failedLog
    ? "Let the AI find and fix the problem?"
    : "Let the AI set up VeoLMS on this server?";
  if (!(await confirm(question, Boolean(values.yes)))) {
    return console.log(
      process.stdin.isTTY
        ? "Nothing was changed."
        : "Nothing was changed. Without a terminal, pass --yes to start.",
    );
  }

  const context = cliContext(shell, values);
  const start = () =>
    runAgent({
      model,
      context,
      firstMessage: firstMessage({
        host: shell.target.host,
        user: shell.target.username,
        port: shell.target.port,
        local: shell.local,
        domain: details.domain,
        academyName: details.academyName,
        version: values.version,
        extras: details.extras,
        failedLog: details.failedLog,
      }),
      conversation: process.stdin.isTTY,
      io: {
        say: (text) => console.log(`\n${text.replace(/^/gm, "  ")}\n`),
        status: (text) => console.log(dim(`  ${text}`)),
        ask: (question) => ask(question, ""),
      },
    });

  try {
    await start();
  } catch (error) {
    // An organization-wide Claude key must name the workspace to bill. The
    // first request failed, so nothing has run yet: ask and start again.
    const message = (error as Error).message;
    if (
      ai.provider !== "claude" ||
      workspaceId ||
      !message.includes("anthropic-workspace-id")
    )
      throw error;
    console.log(
      dim(
        "\n  This Claude key is for your whole organization, so it needs a workspace ID.",
      ),
    );
    console.log(
      dim(
        "  Find it in the Claude Console: Settings → Workspaces (it starts with wrkspc_). Next time, pass --workspace.",
      ),
    );
    workspaceId = (await ask("Workspace ID")).trim();
    if (!workspaceId) throw error;
    model = await makeModel();
    await start();
  }
}

/** Tool results are written for the AI; this rewords the ones a person reads. */
function forPerson(output: string): string {
  const skipped = output.match(
    /^The creator skipped (.+?) for now\..*?later with: (.+)$/s,
  );
  if (skipped)
    return `Skipped ${skipped[1]}. To set it up later: ${skipped[2]}`;
  return output
    .replace(
      "ask the creator to check it arrived, also in spam",
      "check that it arrived, also in spam",
    )
    .replace(
      "were shown to the creator directly; ask them to add it in Razorpay and tell you when done.",
      "are shown above; add them in Razorpay.",
    );
}

/** Reads a value from /opt/veolms/.env on the server. */
async function envValue(shell: Shell, key: string): Promise<string> {
  const found = await shell.execRoot(
    `grep -E '^${key}=' /opt/veolms/.env 2>/dev/null | tail -1 | cut -d= -f2-`,
    { timeoutMs: 15_000 },
  );
  return found.output.trim().replace(/^['"]|['"]$/g, "");
}

/**
 * Runs on the server itself, started by the installer or ./veolms:
 *   server ai [--fix]          AI installs (or repairs) VeoLMS and sets up extras
 *   server extras              asks which extras to set up, without AI
 *   server settings <feature>  one feature, without AI
 */
async function serverMain(args: string[], values: CliValues): Promise<void> {
  const [command, feature] = args;
  const shell = await LocalShell.open();
  const context = cliContext(shell, values);
  const domainNow = await envValue(shell, "VEOLMS_DOMAIN");

  if (command === "settings") {
    let id = feature as FeatureId | undefined;
    if (!id) {
      const [picked] = await pickExtras(
        undefined,
        "Which one do you want to set up?",
      );
      id = picked;
    }
    if (!id || !(id in FEATURES))
      throw new Error(`Say which: ${Object.keys(FEATURES).join(", ")}.`);
    const domain =
      id === "cloudflare_dns"
        ? values.domain ||
          domainNow ||
          (await ask("Academy address (like learn.example.com)"))
        : undefined;
    const result = await runTool(context, "configure_feature", {
      feature: id,
      domain,
    });
    console.log(`\n${forPerson(result.output).replace(/^/gm, "  ")}\n`);
    if (result.isError) process.exitCode = 1;
    return;
  }

  if (command === "extras") {
    if (!domainNow) throw new Error("VeoLMS is not installed here yet.");
    // Only video and file storage is asked right after the install, with
    // VeoLMS Media as the recommended default. Email, Google and payments
    // wait for later (./veolms settings).
    const extras =
      values.with !== undefined ? await pickExtras(values.with) : pickStorage();
    for (const id of extras) {
      const result = await runTool(context, "configure_feature", {
        feature: id,
      });
      console.log(`\n${forPerson(result.output).replace(/^/gm, "  ")}`);
    }
    const left = (Object.keys(FEATURES) as FeatureId[]).filter(
      (id) =>
        id !== "cloudflare_dns" &&
        !DERIVED.includes(id) &&
        !extras.includes(id),
    );
    if (left.length)
      console.log(
        dim(
          `\n  Later: cd /opt/veolms && ./veolms settings   (${left.map((id) => FEATURES[id].title).join(", ")})\n`,
        ),
      );
    return;
  }

  if (command === "ai") {
    console.log(
      `\n${bold("VeoLMS setup with AI")}  ${dim("The AI works on this server; your key stays on it only for this run and is not saved.")}\n`,
    );
    const ai = await pickAi(values);
    let failedLog: string | undefined;
    if (values.fix) {
      const log = await shell.execRoot(
        "tail -n 120 /opt/veolms/install.log 2>/dev/null",
        { timeoutMs: 15_000 },
      );
      failedLog = redact(log.output).trim() || "(no install log was found)";
    }
    const domain =
      values.domain ||
      domainNow ||
      (await ask("Academy address (like learn.example.com)"));
    if (!domain) throw new Error("The academy address is needed.");
    const academyName =
      values.name ||
      (await envValue(shell, "ACADEMY_NAME")) ||
      (await ask("Academy name", "My Academy"));
    const extras = await pickExtras(values.with);
    await runWithAi(
      shell,
      ai,
      { domain, academyName, extras, failedLog },
      values,
    );
    return;
  }

  throw new Error("Use: server ai | server extras | server settings <feature>");
}
main().catch((error: Error) => {
  console.error(`\n  ${(error as Error).message}\n`);
  process.exit(1);
});
