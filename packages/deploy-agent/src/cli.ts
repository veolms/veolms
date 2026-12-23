import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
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
  connectConfirm,
  ConnectError,
  connectFinish,
  connectStart,
  envValue,
  FEATURES,
  mediaInUse,
  otherStorage,
  serviceNames,
  STORAGE_TEST,
  VIDEO_TEST,
  type ConnectLink,
  type Feature,
  type FeatureId,
  type MediaService,
  type Menu,
  type MenuOption,
} from "./settings.ts";
import { redact } from "./redact.ts";
import { LocalShell, type Shell } from "./shell.ts";
import { finishSource, readEnv, saveSource, sourceOrigin } from "./source.ts";
import {
  DEFAULT_INSTALL_COMMAND,
  DEPLOY_TOOLS,
  runTool,
  toolJsonSchema,
  type CollectedSettings,
  type DeployContext,
} from "./tools.ts";

const HELP = `VeoLMS on-server setup helper (started by helper.sh or ./veolms).

  server ai [--fix]          AI installs (or repairs) VeoLMS and sets up extras
  server extras              Asks which extras to set up, without AI
  server settings <feature>  Set up one feature (email, google_sign_in, storage, payments, cloudflare_dns)
  source                     Connects VeoLMS Media (video streaming, file storage or both) to an
                             academy that runs without Docker (pnpm connect:media)

Your AI key can come from ANTHROPIC_API_KEY, OPENAI_API_KEY,
GEMINI_API_KEY or XAI_API_KEY. Nothing is sent to VeoLMS: the key goes
only to your AI provider.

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

const isSkip = (answer: string) =>
  ["skip", "s", "n", "no"].includes(answer.toLowerCase());

/** Connects VeoLMS Media: a link to approve in the browser, then a 6-digit code. */
async function connectVeoMedia(
  origin: string,
  read: (key: string) => Promise<string>,
  laterCommand: string,
  services: MediaService[],
): Promise<{ values: Record<string, string>; link: ConnectLink } | null> {
  if (!services.includes("files") && !(await read("STORAGE_BUCKET")))
    console.log(
      `\n  ${bold("Your academy has no file storage yet.")}\n  Pictures, PDFs and thumbnails still need it. To add it later, run this and\n  choose file storage: ${laterCommand}`,
    );
  if (!services.includes("videos") && !(await mediaInUse(read)).videos)
    console.log(
      `\n  ${bold("Video streaming with VeoLMS Media is not connected.")}\n  Lesson videos you upload will not play until you connect it too: only video streaming\n  converts them. To add it later, run this and choose video streaming: ${laterCommand}`,
    );
  try {
    for (;;) {
      const link = await connectStart(origin, services);
      console.log(
        `\n  ${bold(`Connect VeoLMS Media: ${serviceNames(services)}`)}\n\n  1. Open this link in your browser:\n\n     ${bold(cyan(link.url))}\n\n  2. Sign in and approve the connection for ${origin}\n  3. Copy the 6-digit code it shows and paste it here\n`,
      );
      const values = await askConnectCode(read, link);
      if (values !== "expired") return values && { values, link };
      console.log("  This link has expired or was already used.");
      if (!(await confirm("Make a new link?", false))) return null;
    }
  } catch (error) {
    if (!(error instanceof ConnectError)) throw error;
    console.log(
      `\n  ${error.message}\n  Nothing was changed. You can connect it later with: ${laterCommand}`,
    );
    return null;
  }
}

async function askConnectCode(
  read: (key: string) => Promise<string>,
  link: ConnectLink,
): Promise<Record<string, string> | "expired" | null> {
  for (;;) {
    const answer = await ask("Paste the 6-digit code (or type skip)", "");
    if (isSkip(answer)) return null;
    const code = answer.replace(/[\s-]/g, "");
    if (!/^\d{6}$/.test(code)) {
      console.log("  The code is 6 digits, like 123 456.");
      continue;
    }
    let connected: Awaited<ReturnType<typeof connectFinish>>;
    try {
      connected = await connectFinish(link, code);
    } catch (error) {
      if (!(error instanceof ConnectError)) throw error;
      if (error.code === "bad_answer") {
        await connectConfirm(link, false);
        throw error;
      }
      if (error.code === "expired" || error.code === "not_found")
        return "expired";
      console.log(
        error.code === "wrong_code"
          ? "  That code is not right. Check it in your browser and paste it again."
          : error.code === "not_approved"
            ? "  Not approved yet. Open the link above, approve it, then paste the code."
            : `  ${error.message} Wait a moment and paste the code again.`,
      );
      continue;
    }
    console.log(
      `  ${green("✓")} Connected to VeoLMS Media: ${serviceNames(link.services)}${connected.project ? ` (${connected.project})` : ""}.`,
    );
    const { values } = connected;
    const current = await otherStorage(read, values);
    if (current) {
      console.log(
        `\n  ${bold("Your academy already uses another storage")} (${current}).\n  Files already uploaded stay there: they are not moved, and may stop showing in the academy.`,
      );
      const go = await ask("Switch to VeoLMS Media anyway? [y/N]", "n");
      if (!["y", "yes"].includes(go.toLowerCase())) {
        await connectConfirm(link, false);
        console.log("  Nothing was changed.");
        return null;
      }
    }
    return values;
  }
}

/** A plain numbered choice, nothing else on screen. Null when skipped. */
async function pickOption(menu: Menu): Promise<MenuOption | null> {
  console.log(`\n  ${bold(menu.title)}\n`);
  menu.options.forEach((option, index) =>
    console.log(
      `    ${index + 1}  ${option.label}${option.recommended ? ` ${green("(recommended)")}` : ""}${option.soon ? ` ${dim(`(${option.soon})`)}` : ""}`,
    ),
  );
  console.log("");
  for (;;) {
    const pick = await ask(
      `Choose 1-${menu.options.length} (or type skip)`,
      String(menu.default),
    );
    if (isSkip(pick)) return null;
    const option = menu.options[Number(pick) - 1];
    if (!option) console.log(dim("  Type a number from the list."));
    else if (option.soon)
      console.log(dim(`  ${option.label} is ${option.soon}. Pick another.`));
    else return option;
  }
}

/** Asks the creator for one feature's keys, with the steps to get them. */
async function promptFeature(
  shell: Shell,
  feature: Feature,
  domain: string,
): Promise<CollectedSettings | null> {
  if (!process.stdin.isTTY) return null;
  const menu = feature.menu;
  let services: MediaService[] = [];
  if (menu) {
    const chosen = await pickOption(menu);
    if (!chosen) return null;
    if (chosen.id !== feature.id)
      return promptFeature(shell, FEATURES[chosen.id], domain);
    services = chosen.services ?? [];
  }
  if (feature.id === "storage") {
    const publicUrl = await envValue(shell, "PUBLIC_URL");
    const connected = await connectVeoMedia(
      URL.canParse(publicUrl) ? new URL(publicUrl).origin : `https://${domain}`,
      (key) => envValue(shell, key),
      "cd /opt/veolms && ./veolms settings storage",
      services,
    );
    if (!connected) return null;
    console.log(dim("  Saving, restarting and testing (about a minute) ..."));
    return { feature: "storage", ...connected };
  }
  let disconnectVeoMedia = false;
  let mediaSeen: CollectedSettings["mediaSeen"];
  if (feature.id === "storage_own") {
    const used = await mediaInUse((key) => envValue(shell, key));
    mediaSeen = used;
    const keepVideos =
      used.videos &&
      (await confirm("Keep video streaming with VeoLMS Media?", false));
    if (used.files || (used.videos && !keepVideos)) {
      console.log(
        keepVideos
          ? `\n  ${bold("This moves your file storage away from VeoLMS Media.")}\n  • Files already there stop showing in the academy until you connect it again. Nothing is deleted there.\n  • Video streaming stays connected.\n`
          : `\n  ${bold("This disconnects VeoLMS Media from your academy.")}\n${used.videos ? "  • New videos stop going to VeoLMS Media.\n" : ""}  • ${!used.videos ? "Files" : used.files ? "Videos and files" : "Videos"} already there stop showing in the academy until you connect it again. Nothing is deleted there.\n${used.videos ? "  • Protected course video streaming from your own bucket is not in the self-hosted package yet.\n" : ""}`,
      );
      const go = await ask(
        keepVideos
          ? "Use your own bucket for files? [y/N]"
          : "Disconnect it and use your own bucket? [y/N]",
        "n",
      );
      if (!["y", "yes"].includes(go.toLowerCase())) {
        console.log("  Nothing was changed.");
        return null;
      }
      disconnectVeoMedia = !keepVideos;
    }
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
      if (isSkip(await ask("Press Enter when you have them, or type skip", "")))
        return null;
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
  return { feature: feature.id, values, disconnectVeoMedia, mediaSeen };
}

function cliContext(ssh: Shell, values: { trust?: boolean }): DeployContext {
  return {
    async connect() {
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
    collectSettings: (feature, domain) => promptFeature(ssh, feature, domain),
    progress: (text) => console.log(`\n  ${text}\n`),
    settingsCommand: (feature) =>
      `cd /opt/veolms && ./veolms settings ${feature}`,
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
  [
    "3",
    "storage",
    "Video streaming and file storage (VeoLMS Media recommended)",
  ],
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

// What to connect (VeoLMS Media or your own storage) is asked by promptFeature.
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
  if (positionals[0] === "server")
    return serverMain(positionals.slice(1), values);
  if (positionals[0] === "source") return sourceMain();
  throw new Error(
    "See --help. Run this via helper.sh or ./veolms on the server.",
  );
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
    .replaceAll("TEST_OK ", "passed, ")
    .replaceAll("TEST_FAILED ", "FAILED, ")
    .replace(/\nVeoLMS Media was disconnected, as the creator confirmed\./, "")
    .replace(
      "ask the creator to check it arrived, also in spam",
      "check that it arrived, also in spam",
    )
    .replace(
      "were shown to the creator directly; ask them to add it in Razorpay and tell you when done.",
      "are shown above; add them in Razorpay.",
    );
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

/** Connects VeoLMS Media to a source checkout, which has no Docker and no ./veolms. */
async function sourceMain(): Promise<void> {
  const root = resolve(import.meta.dirname, "../../..");
  const file = resolve(root, ".env");
  const env = readEnv(file);
  if (!process.stdin.isTTY)
    throw new Error("Run this in a terminal: it asks for a 6-digit code.");
  const origin = sourceOrigin(env);
  const menu = FEATURES.storage.menu!;
  const chosen = await pickOption({
    ...menu,
    options: menu.options.filter((option) => option.services),
  });
  if (!chosen) return;
  const connected = await connectVeoMedia(
    origin,
    async (key) => env[key] ?? "",
    "pnpm connect:media",
    chosen.services!,
  );
  if (!connected) return;
  const { values, link } = connected;
  const saved = await saveSource(file, values, link);
  const runTest = (name: string, script: string, otherwise: string) => {
    const test = spawnSync(process.execPath, ["-e", script], {
      cwd: resolve(root, "packages/storage"),
      env: { ...process.env, ...values },
      encoding: "utf8",
      timeout: 90_000,
    });
    const result = redact(test.stdout ?? "").trim();
    console.log(
      `  ${name} test: ${forPerson(result) || `could not run here. ${otherwise}`}`,
    );
    return result.includes("TEST_OK") ? [] : [name];
  };
  const runTests = () => [
    ...(link.services.includes("videos")
      ? runTest(
          "Video streaming",
          VIDEO_TEST,
          "Upload a lesson video in your academy to check it.",
        )
      : []),
    ...(link.services.includes("files")
      ? runTest(
          "Storage",
          STORAGE_TEST,
          "Upload a file in your academy to check it.",
        )
      : []),
  ];
  if (!(await finishSource(saved, link, ask, runTests))) return;
  if (!link.services.includes("files")) return;
  console.log(
    `\n  ${bold("Last step:")} rebuild and publish the website as you normally do (pnpm build:web).\n  The media address is part of its files. If you build it on another computer, set\n  VITE_CDN_URL=${values.CDN_URL} there first.\n`,
  );
}

main().catch((error: Error) => {
  console.error(`\n  ${(error as Error).message}\n`);
  process.exit(1);
});
