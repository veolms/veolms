import { Resolver } from "node:dns/promises";
import { isIP, Socket } from "node:net";
import { z } from "zod";
import { findSetupLink, redact, tail } from "./redact.ts";
import {
  afterTests,
  cloudflareDns,
  connectConfirm,
  FEATURES,
  newSecret,
  publicSummary,
  rebuildWebsite,
  EMAIL_FEATURES,
  envValue,
  keptSettings,
  mediaInUse,
  restoreSettings,
  saveSettings,
  serviceNames,
  testFeature,
  testVideos,
  type ConnectLink,
  type Feature,
  type FeatureId,
  type MediaService,
  VEO_MEDIA_FILE_KEYS,
  VEO_MEDIA_VIDEO_KEYS,
  websiteIsFor,
} from "./settings.ts";
import { shellQuote, type Shell } from "./shell.ts";
import { webhookWarning } from "./source.ts";

/** What the creator gave in the private prompt. */
export interface CollectedSettings {
  /** The feature they picked: a menu can lead to another one. */
  feature: FeatureId;
  values: Record<string, string>;
  /** They agreed to stop using VeoLMS Media, video streaming included. */
  disconnectVeoMedia?: boolean;
  /** What VeoLMS Media was in use for when an own bucket was chosen. */
  mediaSeen?: Record<MediaService, boolean>;
  /** The approved Veo Media link. Holds a secret: never put it in a result. */
  link?: ConnectLink;
}

/** What the tools need from whoever runs them (our agent, or the MCP server). */
export interface DeployContext {
  /** Opens a connection (or reuses the open one to the same server). */
  connect(server: { host: string; user: string; port: number }): Promise<Shell>;
  current(): Shell | null;
  /**
   * Shows the one-time setup link to the creator without the AI. Returns
   * true if it did; false means the AI must pass it on (MCP).
   */
  showSetupLink(link: string): boolean;
  /**
   * Asks the creator for a feature's keys, outside the AI. Returns null when
   * they skip it. Absent: tell the creator to run the settings command.
   */
  collectSettings?: (
    feature: Feature,
    domain: string,
  ) => Promise<CollectedSettings | null>;
  /** Shows something secret to the creator only. False: the AI must pass it on. */
  showPrivately(title: string, lines: string[]): boolean;
  /** Tells the creator what is happening during a long step. */
  progress?(text: string): void;
  /** How the creator runs the settings command for this server. */
  settingsCommand(feature: FeatureId): string;
  /** Asks the creator before run_command. Absent: the AI app asks (MCP). */
  approveCommand?: (command: string, why: string) => Promise<boolean>;
  /** The install command, before its options. */
  installCommand: string;
}

export interface DeployTool {
  name: string;
  title: string;
  description: string;
  schema: z.ZodObject;
  /** False for tools that only read. */
  changes: boolean;
  run(context: DeployContext, input: Record<string, unknown>): Promise<string>;
}

export const DEFAULT_INSTALL_COMMAND =
  "curl -fsSL https://veolms.org/install | sh -s --";
const VEOLMS_DIR = "/opt/veolms";
const JOB_LOG = "/var/log/veolms-setup.log";
const JOB_PID = "/var/run/veolms-setup.pid";
const JOB_EXIT = "VEOLMS_JOB_EXIT=";

const domainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
  .pipe(
    z
      .string()
      .regex(
        /^(localhost|([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/,
        "Give a domain like learn.example.com",
      ),
  );

function defineTool<S extends z.ZodObject>(tool: {
  name: string;
  title: string;
  description: string;
  schema: S;
  changes: boolean;
  run(context: DeployContext, input: z.infer<S>): Promise<string>;
}): DeployTool {
  return tool as unknown as DeployTool;
}

function connected(context: DeployContext): Shell {
  const ssh = context.current();
  if (!ssh)
    throw new Error(
      "Not connected to a server yet. Call connect_server first.",
    );
  return ssh;
}

/** Tries a TCP port from this computer: shows whether a firewall blocks it. */
function probePort(host: string, port: number): Promise<string> {
  return new Promise((resolve) => {
    const socket = new Socket();
    const done = (text: string) => {
      socket.destroy();
      resolve(text);
    };
    socket.setTimeout(5_000);
    socket.once("connect", () => done("open, answering"));
    socket.once("timeout", () =>
      done("BLOCKED (no answer; a firewall drops it)"),
    );
    socket.once("error", (error: NodeJS.ErrnoException) =>
      done(
        error.code === "ECONNREFUSED"
          ? "open, nothing answering yet"
          : `could not test (${error.code ?? error.message})`,
      ),
    );
    socket.connect(port, host);
  });
}

async function webPortReport(ip: string, local?: boolean): Promise<string> {
  // From inside the server, a test of its own address proves nothing about
  // the cloud firewall; the academy address is checked from outside later.
  if (local)
    return "Ports 80/443 cannot be tested from inside the server. If the academy address does not open in a browser after the install, the cloud provider's firewall is the likely cause.";
  const [http, https] = await Promise.all([
    probePort(ip, 80),
    probePort(ip, 443),
  ]);
  return `From this computer: port 80 ${http}; port 443 ${https}.`;
}

async function startJob(ssh: Shell, job: string): Promise<string> {
  const wrapped = `${job}; echo "${JOB_EXIT}$?"`;
  const script = [
    `if [ -f ${JOB_PID} ] && kill -0 "$(cat ${JOB_PID})" 2>/dev/null; then echo BUSY; exit 0; fi`,
    `: > ${JOB_LOG}; chmod 600 ${JOB_LOG}`,
    `if command -v setsid >/dev/null 2>&1; then detach=setsid; else detach=; fi`,
    `$detach nohup sh -c ${shellQuote(wrapped)} >> ${JOB_LOG} 2>&1 < /dev/null &`,
    `echo $! > ${JOB_PID}; echo STARTED`,
  ].join("\n");
  const result = await ssh.execRoot(script, { timeoutMs: 30_000 });
  if (result.output.includes("BUSY"))
    return "An install or update is already running. Call install_progress to follow it.";
  if (!result.output.includes("STARTED"))
    throw new Error(`Could not start it: ${redact(result.output).trim()}`);
  return "Started on the server. It keeps running even if this connection drops. Call install_progress to follow it (it usually takes 3 to 6 minutes).";
}

const connectServer = defineTool({
  name: "connect_server",
  title: "Connect to the server",
  description:
    "Connects to the creator's server over SSH and reports what is on it: system, memory, disk, Docker, whether VeoLMS is already installed, firewall, and whether ports 80 and 443 can be reached. Call this first.",
  schema: z.object({
    host: z
      .string()
      .trim()
      .min(1)
      .describe("The server's IP address or host name"),
    user: z
      .string()
      .trim()
      .min(1)
      .default("root")
      .describe("SSH user, usually root"),
    port: z
      .number()
      .int()
      .min(1)
      .max(65535)
      .default(22)
      .describe("SSH port, usually 22"),
  }),
  changes: false,
  async run(context, input) {
    const ssh = await context.connect(input);
    const facts = [
      ". /etc/os-release 2>/dev/null",
      'echo "System: ${PRETTY_NAME:-$(uname -s)} ($(uname -m))"',
      'echo "CPU cores: $(nproc 2>/dev/null)"',
      `awk '/MemTotal/ {printf "Memory: %d MB\\n", $2/1024}' /proc/meminfo`,
      `df -Pm / | awk 'NR==2 {printf "Free disk: %d GB of %d GB\\n", $4/1024, $2/1024}'`,
      'if command -v docker >/dev/null 2>&1; then echo "Docker: $(docker --version 2>/dev/null)"; else echo "Docker: not installed (the installer adds it)"; fi',
      `if [ -f ${VEOLMS_DIR}/.env ]; then echo "VeoLMS: installed in ${VEOLMS_DIR} for $(grep -E '^VEOLMS_DOMAIN=' ${VEOLMS_DIR}/.env | cut -d= -f2) (image $(grep -E '^VEOLMS_IMAGE=' ${VEOLMS_DIR}/.env | cut -d= -f2))"; else echo "VeoLMS: not installed"; fi`,
      `busy=$( (ss -ltnpH 2>/dev/null || netstat -ltnp 2>/dev/null) | awk '$4 ~ /[:.](80|443)$/' )`,
      'if [ -n "$busy" ]; then echo "Ports 80/443 already in use:"; echo "$busy"; else echo "Ports 80/443: free"; fi',
      'if command -v ufw >/dev/null 2>&1; then echo "Firewall (ufw): $(ufw status 2>/dev/null | head -1)"; fi',
      'if command -v firewall-cmd >/dev/null 2>&1; then echo "Firewall (firewalld): $(firewall-cmd --state 2>&1)"; fi',
    ].join("\n");
    const result =
      ssh.sudo === "none" ? await ssh.exec(facts) : await ssh.execRoot(facts);
    const access =
      ssh.sudo === "root"
        ? "Logged in as root."
        : ssh.sudo === "none"
          ? `Logged in as ${ssh.target.username}, WITHOUT root rights: the install needs root or sudo.`
          : `Logged in as ${ssh.target.username}, with sudo.`;
    const visit = ssh as Shell & { firstVisit?: boolean; fingerprint?: string };
    return [
      ssh.local
        ? `Running on the server itself (${ssh.target.host}, public IP ${ssh.remoteIp}) as root. No SSH is needed.`
        : `Connected to ${ssh.target.host} (IP ${ssh.remoteIp}). ${access}`,
      visit.firstVisit
        ? `First connection to this server; its fingerprint ${visit.fingerprint} is now remembered.`
        : "",
      redact(result.output).trim(),
      await webPortReport(ssh.remoteIp, ssh.local),
    ]
      .filter(Boolean)
      .join("\n");
  },
});

const CLOUDFLARE_RANGES = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
];

function ipv4ToNumber(ip: string): number {
  return ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
}

function inCloudflare(ip: string): boolean {
  if (isIP(ip) !== 4) return false;
  const value = ipv4ToNumber(ip);
  return CLOUDFLARE_RANGES.some((range) => {
    const [base, bits] = range.split("/") as [string, string];
    const size = 2 ** (32 - Number(bits));
    const start = ipv4ToNumber(base);
    return value >= start && value < start + size;
  });
}

const checkDomain = defineTool({
  name: "check_domain",
  title: "Check the domain",
  description:
    "Looks up where a domain points (using public DNS, not this computer's cache) and compares it with the connected server's IP. The HTTPS certificate can only be issued once the domain points to the server.",
  schema: z.object({
    domain: domainSchema.describe(
      "The academy address, like learn.example.com",
    ),
  }),
  changes: false,
  async run(context, { domain }) {
    if (domain === "localhost")
      return "localhost needs no DNS record (only for trying VeoLMS on one computer).";
    const resolver = new Resolver({ timeout: 5_000, tries: 2 });
    resolver.setServers(["1.1.1.1", "8.8.8.8"]);
    const lookup = async (kind: "A" | "AAAA") => {
      try {
        return kind === "A"
          ? await resolver.resolve4(domain)
          : await resolver.resolve6(domain);
      } catch {
        return [] as string[];
      }
    };
    const [v4, v6] = await Promise.all([lookup("A"), lookup("AAAA")]);
    const serverIp = context.current()?.remoteIp;
    const lines = [
      `${domain}: A records ${v4.join(", ") || "none"}; AAAA records ${v6.join(", ") || "none"}.`,
    ];
    if (!serverIp) {
      lines.push(
        "Not connected to a server, so there is nothing to compare with.",
      );
    } else if (v4.length === 0) {
      lines.push(
        `It does not point anywhere yet. The creator must add a DNS record at their domain company: type A, name ${domain.split(".").length > 2 ? domain.split(".")[0] : "@"}, value ${serverIp}. Changes usually show within minutes, sometimes up to an hour.`,
      );
    } else if (v4.includes(serverIp)) {
      lines.push(`It points to this server (${serverIp}). Good.`);
      if (v4.length > 1)
        lines.push(
          `It also points to ${v4.filter((ip) => ip !== serverIp).join(", ")}: remove those A records.`,
        );
    } else if (v4.some(inCloudflare)) {
      lines.push(
        `It goes through Cloudflare's proxy (orange cloud). For the first setup, switch the record to "DNS only" (grey cloud) with value ${serverIp}, so the server can get its certificate. It can go back to proxied afterwards with SSL mode "Full (strict)".`,
      );
    } else {
      lines.push(
        `It points to ${v4.join(", ")}, not to this server (${serverIp}). Change the A record's value to ${serverIp}.`,
      );
    }
    if (serverIp && v6.length > 0 && isIP(serverIp) === 4)
      lines.push(
        "It also has AAAA (IPv6) records. If they are not this server's IPv6 address, remove them, or the certificate may fail.",
      );
    return lines.join("\n");
  },
});

const openWebPorts = defineTool({
  name: "open_web_ports",
  title: "Open ports 80 and 443",
  description:
    "Opens ports 80 and 443 in the server's own firewall (ufw or firewalld) if one is on, then tests both from this computer. A cloud provider's firewall (DigitalOcean, AWS security groups, Hetzner) cannot be changed from the server: if a port still shows BLOCKED, tell the creator how to open it there.",
  schema: z.object({}),
  changes: true,
  async run(context) {
    const ssh = connected(context);
    const script = [
      "if command -v ufw >/dev/null 2>&1 && ufw status | grep -q 'Status: active'; then",
      "  ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && echo 'ufw: allowed 80 and 443.'",
      "elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then",
      "  firewall-cmd --permanent --add-service=http --add-service=https >/dev/null && firewall-cmd --reload >/dev/null && echo 'firewalld: allowed http and https.'",
      "else",
      "  echo 'No firewall is on inside the server; nothing to change there.'",
      "fi",
    ].join("\n");
    const result = await ssh.execRoot(script, { timeoutMs: 60_000 });
    return `${redact(result.output).trim()}\n${await webPortReport(ssh.remoteIp, ssh.local)}`;
  },
});

const installVeolms = defineTool({
  name: "install_veolms",
  title: "Install VeoLMS",
  description:
    "Starts the VeoLMS install on the server: Docker (if missing), the VeoLMS files in /opt/veolms, the database, the website and the HTTPS certificate. It runs in the background on the server; then call install_progress until it finishes. Check the domain first.",
  schema: z.object({
    domain: domainSchema.describe(
      "The academy address, like learn.example.com",
    ),
    academy_name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .describe("The academy's name"),
    version: z
      .string()
      .regex(/^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/)
      .optional()
      .describe("A release like v1.2.0. Leave out for the newest."),
    again: z
      .boolean()
      .default(false)
      .describe(
        "true to run the installer again after you fixed why it failed. It keeps the settings, secrets and data.",
      ),
  }),
  changes: true,
  async run(context, { domain, academy_name, version, again }) {
    const ssh = connected(context);
    const existing = await ssh.execRoot(
      `test -f ${VEOLMS_DIR}/.env && echo YES || echo NO`,
      { timeoutMs: 20_000 },
    );
    if (existing.output.includes("YES") && !again)
      return `VeoLMS is already installed on this server (${VEOLMS_DIR}). Use academy_status to check it, or update_veolms to move to a newer version. If an earlier install failed and you fixed the cause, call install_veolms with again: true.`;
    const options = [
      "--domain",
      shellQuote(domain),
      "--name",
      shellQuote(academy_name),
      "--yes",
      // On the server itself the files of the chosen release are already there.
      ...(version && !ssh.local ? ["--version", shellQuote(version)] : []),
    ].join(" ");
    return startJob(ssh, `${context.installCommand} ${options}`);
  },
});

const installProgress = defineTool({
  name: "install_progress",
  title: "Follow the install",
  description:
    "Waits up to wait_seconds for the running install or update, then reports whether it is still running, finished or failed, with the end of its log. Call it again while it is running.",
  schema: z.object({
    wait_seconds: z.number().int().min(0).max(50).default(45),
  }),
  changes: false,
  async run(context, { wait_seconds }) {
    const ssh = connected(context);
    const deadline = Date.now() + wait_seconds * 1000;
    let log = "";
    for (;;) {
      const result = await ssh.execRoot(
        `[ -f ${JOB_LOG} ] && tail -c 200000 ${JOB_LOG} || echo NO_JOB`,
        { timeoutMs: 30_000 },
      );
      log = result.output;
      if (log.trim() === "NO_JOB")
        return "Nothing has been started on this server yet.";
      if (log.includes(JOB_EXIT) || Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 4_000));
    }
    const exit = log.match(new RegExp(`${JOB_EXIT}(\\d+)`));
    const lines = redact(log.replace(new RegExp(`${JOB_EXIT}\\d+\\s*`), ""))
      .trimEnd()
      .split("\n");
    const recent = tail(lines.slice(-70).join("\n"), 8_000);
    if (!exit) return `Still running. Latest lines:\n${recent}`;
    if (exit[1] !== "0")
      return `It FAILED (exit code ${exit[1]}). End of the log:\n${recent}`;
    const link = findSetupLink(log);
    let next = "";
    if (link) {
      next = context.showSetupLink(link)
        ? "\nThe one-time setup link was shown to the creator directly (you only see a hidden copy). Tell them to open it to finish setting up the academy in their browser."
        : `\nThe one-time setup link (give it to the creator exactly; they finish setting up the academy in their browser with it): ${link}`;
    } else {
      next = "\nNo setup link was printed, so do not promise the creator one.";
    }
    return `Finished successfully. End of the log:\n${recent}${next}`;
  },
});

const academyStatus = defineTool({
  name: "academy_status",
  title: "Check the academy",
  description:
    "Shows the state of each VeoLMS service on the server and the API's readiness, and opens the academy's address over HTTPS from this computer.",
  schema: z.object({}),
  changes: false,
  async run(context) {
    const ssh = connected(context);
    const result = await ssh.execRoot(
      `cd ${VEOLMS_DIR} 2>/dev/null || { echo "VeoLMS is not installed."; exit 0; }; ./veolms status; echo; grep -E '^VEOLMS_DOMAIN=' .env`,
      { timeoutMs: 90_000 },
    );
    const domain = result.output.match(/^VEOLMS_DOMAIN=(\S+)/m)?.[1];
    let outside = "";
    if (domain && domain !== "localhost") {
      try {
        const response = await fetch(`https://${domain}/v1/ready`, {
          signal: AbortSignal.timeout(15_000),
        });
        outside = `From this computer: https://${domain}/v1/ready answered ${response.status}.`;
      } catch (error) {
        const cause = (error as { cause?: { code?: string; message?: string } })
          .cause;
        outside = `From this computer: https://${domain} could not be opened (${cause?.code ?? cause?.message ?? (error as Error).message}).`;
      }
    }
    return [tail(redact(result.output).trim()), outside]
      .filter(Boolean)
      .join("\n");
  },
});

const readLogs = defineTool({
  name: "read_logs",
  title: "Read service logs",
  description:
    "Shows the last lines of one VeoLMS service's log: api, caddy (web server and HTTPS certificate), postgres, migrate (database updates) or web-build (website).",
  schema: z.object({
    service: z
      .enum(["api", "caddy", "postgres", "migrate", "web-build"])
      .default("api"),
    lines: z.number().int().min(10).max(500).default(150),
  }),
  changes: false,
  async run(context, { service, lines }) {
    const ssh = connected(context);
    const result = await ssh.execRoot(
      `cd ${VEOLMS_DIR} && docker compose --env-file .env logs --no-color --tail=${lines} ${service}`,
      { timeoutMs: 60_000 },
    );
    return tail(redact(result.output).trim()) || "(empty)";
  },
});

const updateVeolms = defineTool({
  name: "update_veolms",
  title: "Update VeoLMS",
  description:
    "Saves a database backup, then moves VeoLMS to the newest release (or the version given; also used to go back). Runs in the background; follow it with install_progress.",
  schema: z.object({
    version: z
      .string()
      .regex(/^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/)
      .optional()
      .describe("A release like v1.2.0. Leave out for the newest."),
  }),
  changes: true,
  async run(context, { version }) {
    const ssh = connected(context);
    return startJob(
      ssh,
      `cd ${VEOLMS_DIR} && ./veolms update${version ? ` ${shellQuote(version)}` : ""}`,
    );
  },
});

const FEATURE_IDS = Object.keys(FEATURES) as [FeatureId, ...FeatureId[]];

const configureFeature = defineTool({
  name: "configure_feature",
  title: "Set up a feature",
  description:
    "Sets up something that needs the creator's own keys: email (sign-in codes), google_sign_in, storage (VeoLMS Media, the recommended choice: in the prompt the creator picks video streaming and file storage, or only one of them), storage_own (their own S3-compatible bucket for files; video streaming can stay with VeoLMS Media), payments (Razorpay), or cloudflare_dns (adds the domain's DNS record when its DNS is on Cloudflare). The creator is shown exactly where to get each key and types it into a private prompt; for storage they instead open a link, approve it in the browser and type a 6-digit code into that prompt. You never see the values or the code. If VeoLMS Media is in use, storage_own asks the creator in that prompt whether to keep its video streaming, and to confirm anything it disconnects. Then it saves them on the server, restarts the academy, and tests them for real. cloudflare_dns works before the install (give domain); the others need VeoLMS installed.",
  schema: z.object({
    feature: z.enum(FEATURE_IDS),
    domain: domainSchema
      .optional()
      .describe("Only for cloudflare_dns: the academy address"),
  }),
  changes: true,
  async run(context, { feature: asked, domain }) {
    const ssh = connected(context);
    let academyDomain = domain;
    if (asked === "cloudflare_dns") {
      if (!academyDomain)
        throw new Error("Give the domain for cloudflare_dns.");
    } else {
      const found = await ssh.execRoot(
        `grep -E '^VEOLMS_DOMAIN=' ${VEOLMS_DIR}/.env 2>/dev/null | cut -d= -f2`,
        { timeoutMs: 20_000 },
      );
      academyDomain = found.output.trim().replace(/^['"]|['"]$/g, "");
      if (!academyDomain)
        return "VeoLMS is not installed on this server yet. Install it first.";
    }
    if (!context.collectSettings)
      return `The keys must not go through the chat. Ask the creator to run this on their own computer, then tell you when it is done: ${context.settingsCommand(asked)}`;
    const collected = await context.collectSettings(
      FEATURES[asked],
      academyDomain!,
    );
    if (!collected)
      return `The creator skipped ${FEATURES[asked].title} for now. Do not ask again unless they bring it up; it can be done later with: ${context.settingsCommand(asked)}`;
    const { feature, values, disconnectVeoMedia, mediaSeen, link } = collected;
    const definition = FEATURES[feature];

    if (feature === "cloudflare_dns")
      return `${await cloudflareDns(values.CLOUDFLARE_TOKEN ?? "", academyDomain!, ssh.remoteIp)} Call check_domain next (it can take a minute to show).`;

    const toSave: Record<string, string> = { ...definition.fixed };
    for (const field of definition.fields)
      if (field.saved !== false && values[field.key])
        toSave[field.key] = values[field.key]!;
    const webhookSecret = feature === "payments" ? newSecret() : null;
    if (webhookSecret) toSave.RAZORPAY_WEBHOOK_SECRET = webhookSecret;

    const read = (key: string) => envValue(ssh, key);
    const oldCdnUrl = await read("CDN_URL");
    const media = await mediaInUse(read);
    if (
      feature === "storage_own" &&
      ((media.files && !mediaSeen?.files) ||
        (media.videos && !mediaSeen?.videos))
    )
      throw new Error(
        `Nothing was saved: this academy was connected to VeoLMS Media meanwhile. Run it again to see what would change: ${context.settingsCommand(feature)}`,
      );
    const filesLeave = feature === "storage_own" && media.files;
    // The old one belongs to Veo Media; compose refuses to start without any.
    if (filesLeave) toSave.CDN_SIGNING_SECRET = newSecret();

    const services = link?.services ?? [];
    const saved = await saveSettings(
      ssh,
      toSave,
      [
        ...(disconnectVeoMedia ? VEO_MEDIA_VIDEO_KEYS : []),
        ...(filesLeave ? VEO_MEDIA_FILE_KEYS : []),
      ],
      keptSettings(services),
    );
    if (!saved.ok) {
      // Restore not certain: the academy may be running on the new keys.
      if (link && saved.restored) await connectConfirm(link, false);
      return `${definition.title} FAILED: ${saved.detail}\nTry again with: ${context.settingsCommand(feature)}`;
    }
    const isStorage = feature.startsWith("storage");
    const tests: Array<[string, string]> = [];
    if (services.includes("videos"))
      tests.push(["Video streaming", await testVideos(ssh)]);
    if (feature !== "storage" || services.includes("files"))
      tests.push([
        isStorage ? "Storage" : "",
        await testFeature(ssh, feature, values),
      ]);
    const lines = [
      // Nothing in the connected settings is for a person to read.
      feature === "storage"
        ? `Connected to VeoLMS Media: ${serviceNames(services)}.\nThe academy restarted and is answering.`
        : `${definition.title} saved (${publicSummary(definition, values)}). ${saved.detail}`,
    ];
    for (const [name, result] of tests)
      if (result) lines.push(`${name ? `${name} test` : "Test"}: ${result}`);
    const failed = tests
      .filter(([, result]) => isStorage && !result.includes("TEST_OK"))
      .map(([name]) => name);
    lines.push(
      ...(await afterTests(failed, context.settingsCommand(feature), link)),
    );
    if (services.includes("videos")) {
      const publicUrl = await read("PUBLIC_URL");
      const warning = await webhookWarning(
        URL.canParse(publicUrl)
          ? new URL(publicUrl).origin
          : `https://${academyDomain}`,
        {
          STORAGE_ACCESS_KEY_ID: await read("STORAGE_ACCESS_KEY_ID"),
          ...toSave,
        },
        "Check that your academy opens at this address from outside.",
      );
      if (warning) lines.push(warning);
    }
    // Email that cannot log in would stop sign-in codes arriving: put the old settings back.
    if (
      EMAIL_FEATURES.includes(feature) &&
      tests.some(([, result]) => result.includes("could not log in"))
    )
      return `${definition.title} was NOT kept: the server refused the login, so the earlier settings were put back (${await restoreSettings(ssh)}). Check the user name and password and try again.\n${lines.join("\n")}`;
    if (disconnectVeoMedia) {
      context.progress?.(
        "VeoLMS Media is disconnected. Its keys for this academy still work: to turn them off, open the Storage page of the VeoLMS Media dashboard and choose Disconnect under Connected academies.",
      );
      lines.push("VeoLMS Media was disconnected, as the creator confirmed.");
    } else if (filesLeave) {
      context.progress?.(
        "Your files now go to your own bucket. The old file storage key still works: to turn it off, revoke it on the Storage page of the VeoLMS Media dashboard. Do not choose Disconnect under Connected academies if that entry lists video streaming too: it would stop both.",
      );
      lines.push("Video streaming stays with VeoLMS Media.");
    }
    const cdnUrl = filesLeave ? "" : (toSave.CDN_URL ?? oldCdnUrl);
    if (
      (toSave.CDN_URL || feature === "storage_own") &&
      !((await websiteIsFor(ssh, cdnUrl)) ?? cdnUrl === oldCdnUrl)
    ) {
      context.progress?.(
        "Now rebuilding the website with the new media address. This takes a few minutes; please keep this window open.",
      );
      const website = await rebuildWebsite(ssh);
      lines.push(website.detail);
      if (!website.ok) throw new Error(lines.join("\n"));
    }
    if (webhookSecret) {
      const webhook = [
        "In Razorpay: Account & Settings → Webhooks → Add New Webhook.",
        `Webhook URL: https://${academyDomain}/v1/webhooks/razorpay`,
        `Secret: ${webhookSecret}`,
        "Active events: payment.captured, order.paid, payment.failed, refund.created, refund.processed, refund.failed",
      ];
      lines.push(
        context.showPrivately("Add this webhook in Razorpay", webhook)
          ? "The Razorpay webhook address and secret were shown to the creator directly; ask them to add it in Razorpay and tell you when done."
          : `Give the creator these webhook details exactly:\n${webhook.join("\n")}`,
      );
    }
    return lines.join("\n");
  },
});

const runCommand = defineTool({
  name: "run_command",
  title: "Run a command",
  description:
    "Runs one shell command on the server as root, for checks and fixes the other tools do not cover (for example free -h, docker ps, journalctl). Never use it to delete data, print secrets or .env, or change SSH settings. The creator may be asked to approve it.",
  schema: z.object({
    command: z.string().min(1).max(2000),
    why: z
      .string()
      .min(1)
      .max(300)
      .describe(
        "One plain sentence for the creator: what this checks or fixes",
      ),
  }),
  changes: true,
  async run(context, { command, why }) {
    const ssh = connected(context);
    if (context.approveCommand && !(await context.approveCommand(command, why)))
      throw new Error(
        "The creator did not allow this command. Do not run it; find another way or ask them.",
      );
    const result = await ssh.execRoot(command, { timeoutMs: 120_000 });
    const status = result.timedOut
      ? "timed out after 2 minutes"
      : `exit code ${result.code}`;
    return `(${status})\n${tail(redact(result.output).trim()) || "(no output)"}`;
  },
});

export const DEPLOY_TOOLS: DeployTool[] = [
  connectServer,
  checkDomain,
  openWebPorts,
  installVeolms,
  installProgress,
  academyStatus,
  readLogs,
  updateVeolms,
  configureFeature,
  runCommand,
];

/** JSON Schema for a tool's input, as AI providers want it. */
export function toolJsonSchema(tool: DeployTool): Record<string, unknown> {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(tool.schema, {
    io: "input",
  }) as Record<string, unknown>;
  return schema;
}

/** Checks the input, runs the tool, and turns any failure into text for the AI. */
export async function runTool(
  context: DeployContext,
  name: string,
  input: unknown,
): Promise<{ output: string; isError: boolean }> {
  const tool = DEPLOY_TOOLS.find((candidate) => candidate.name === name);
  if (!tool)
    return { output: `There is no tool called ${name}.`, isError: true };
  const parsed = tool.schema.safeParse(input ?? {});
  if (!parsed.success)
    return {
      output: `The input was not valid: ${z.prettifyError(parsed.error)}`,
      isError: true,
    };
  try {
    return { output: await tool.run(context, parsed.data), isError: false };
  } catch (error) {
    return { output: redact((error as Error).message), isError: true };
  }
}
