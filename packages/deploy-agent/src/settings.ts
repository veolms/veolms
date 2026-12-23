import { randomBytes } from "node:crypto";
import { redact } from "./redact.ts";
import { shellQuote, type Shell } from "./shell.ts";

/**
 * Settings only the creator can give (keys from Google, an email provider,
 * a storage provider, Razorpay, Cloudflare). The creator types them into
 * our own prompt; the AI only learns that they were saved and tested.
 */

export type FeatureId =
  | "email"
  | "google_sign_in"
  | "storage"
  | "storage_own"
  | "email_ses"
  | "email_resend"
  | "payments"
  | "cloudflare_dns";

/** What VeoLMS Media can do for an academy; each can be connected on its own. */
export type MediaService = "videos" | "files";

export interface SettingField {
  key: string;
  label: string;
  secret?: boolean;
  /** Shown under the question. */
  hint?: string;
  defaultValue?: (domain: string) => string;
  optional?: boolean;
  pattern?: RegExp;
  patternHelp?: string;
  /** False: used for this run only, never written to the server. */
  saved?: boolean;
}

export interface MenuOption {
  id: FeatureId;
  label: string;
  recommended?: boolean;
  /** Shown beside it, and it can not be picked yet. */
  soon?: string;
  /** What to connect at VeoLMS Media. */
  services?: MediaService[];
}

export interface Menu {
  title: string;
  options: MenuOption[];
  /** Number taken when the creator presses Enter. */
  default: number;
}

export interface Feature {
  id: FeatureId;
  title: string;
  /** Why the academy needs it, in one sentence. */
  why: string;
  guide: string;
  /** What the creator does first, step by step. */
  steps: (domain: string) => string[];
  fields: SettingField[];
  /** Saved as they are, with the creator's values. */
  fixed?: Record<string, string>;
  /** Ways to set this up, shown as a numbered choice. An option with this feature's own id continues here. */
  menu?: Menu;
  /** One line for the terminal prompt, instead of why, steps and guide. */
  brief?: string;
}

const VEOLMS_DIR = "/opt/veolms";

export const FEATURES: Record<FeatureId, Feature> = {
  email: {
    id: "email",
    menu: {
      title: "Email for sign-in codes and receipts",
      default: 2,
      options: [
        {
          id: "email",
          label: "VeoLMS email service",
          recommended: true,
          soon: "coming soon",
        },
        { id: "email_ses", label: "Amazon SES" },
        { id: "email_resend", label: "Resend" },
      ],
    },
    title: "Email",
    why: "Learners get their sign-in codes, receipts and notices by email. Until it is set, codes only appear in ./veolms codes on the server.",
    guide: "https://veolms.org/docs/self-host/email",
    steps: (domain) => [
      "Pick an email sending service and create its SMTP login. Any of these works:",
      "  Brevo (free 300 a day): Settings → SMTP & API → SMTP. Server smtp-relay.brevo.com, port 587.",
      "  Resend: API Keys → create one. Server smtp.resend.com, port 587, user: resend, password: the key.",
      "  Amazon SES: SMTP settings → Create SMTP credentials. Server email-smtp.<region>.amazonaws.com, port 587.",
      "  Gmail or Google Workspace (500 a day): turn on 2-Step Verification, then myaccount.google.com/apppasswords. Server smtp.gmail.com, port 587.",
      `In that service, add and verify your domain (${domain.split(".").slice(-2).join(".")}) so emails do not land in spam. It gives you DNS records to add.`,
    ],
    fields: [
      {
        key: "SMTP_HOST",
        label: "SMTP server",
        hint: "like smtp-relay.brevo.com",
        pattern: /^[a-z0-9.-]+$/i,
        patternHelp: "a host name, without https://",
      },
      {
        key: "SMTP_PORT",
        label: "SMTP port",
        defaultValue: () => "587",
        pattern: /^\d{2,5}$/,
        patternHelp: "a number like 587 or 465",
      },
      { key: "SMTP_USER", label: "SMTP user name" },
      { key: "SMTP_PASS", label: "SMTP password or key", secret: true },
      {
        key: "EMAIL_FROM",
        label: "Send emails from",
        defaultValue: (domain) =>
          `hello@${domain.split(".").slice(-2).join(".")}`,
        hint: "an address on your verified domain",
        pattern: /^[^\s@'"]+@[^\s@'"]+\.[^\s@'"]+$/,
        patternHelp: "an email address",
      },
      {
        key: "TEST_TO",
        label: "Send a test email to",
        hint: "your own address, to check it arrives (press Enter to skip)",
        optional: true,
        saved: false,
        pattern: /^[^\s@'"]+@[^\s@'"]+\.[^\s@'"]+$/,
        patternHelp: "an email address",
      },
    ],
    fixed: { EMAIL_TRANSPORT: "smtp" },
  },
  email_ses: {
    id: "email_ses",
    title: "Email with Amazon SES",
    why: "Sign-in codes, receipts and notices are sent through your Amazon SES account.",
    guide: "https://veolms.org/docs/self-host/email",
    brief:
      "In the Amazon SES console open SMTP settings and create SMTP credentials. Verify your domain first. Guide: veolms.org/docs/self-host/email",
    steps: () => [
      "Amazon SES console → SMTP settings → Create SMTP credentials.",
      "Verify your sending domain in SES so emails do not land in spam.",
    ],
    fields: [
      {
        key: "SMTP_HOST",
        label: "SES SMTP endpoint",
        hint: "email-smtp.<your-region>.amazonaws.com",
        defaultValue: () => "email-smtp.us-east-1.amazonaws.com",
        pattern: /^[a-z0-9.-]+$/i,
        patternHelp: "a host name, without https://",
      },
      { key: "SMTP_USER", label: "SMTP user name" },
      { key: "SMTP_PASS", label: "SMTP password", secret: true },
      {
        key: "EMAIL_FROM",
        label: "Send emails from",
        defaultValue: (domain) =>
          `hello@${domain.split(".").slice(-2).join(".")}`,
        hint: "an address on your verified domain",
        pattern: /^[^\s@'"]+@[^\s@'"]+\.[^\s@'"]+$/,
        patternHelp: "an email address",
      },
      {
        key: "TEST_TO",
        label: "Send a test email to",
        hint: "your own address, to check it arrives (press Enter to skip)",
        optional: true,
        saved: false,
        pattern: /^[^\s@'"]+@[^\s@'"]+\.[^\s@'"]+$/,
        patternHelp: "an email address",
      },
    ],
    fixed: { EMAIL_TRANSPORT: "smtp", SMTP_PORT: "587" },
  },
  email_resend: {
    id: "email_resend",
    title: "Email with Resend",
    why: "Sign-in codes, receipts and notices are sent through your Resend account.",
    guide: "https://veolms.org/docs/self-host/email",
    brief:
      "At resend.com create an API key and add your domain. Guide: veolms.org/docs/self-host/email",
    steps: () => [
      "resend.com → API Keys → create one with sending access.",
      "Domains → add and verify your sending domain.",
    ],
    fields: [
      {
        key: "SMTP_PASS",
        label: "Resend API key",
        secret: true,
        pattern: /^re_[A-Za-z0-9_-]+$/,
        patternHelp: "it starts with re_",
      },
      {
        key: "EMAIL_FROM",
        label: "Send emails from",
        defaultValue: (domain) =>
          `hello@${domain.split(".").slice(-2).join(".")}`,
        hint: "an address on your verified domain",
        pattern: /^[^\s@'"]+@[^\s@'"]+\.[^\s@'"]+$/,
        patternHelp: "an email address",
      },
      {
        key: "TEST_TO",
        label: "Send a test email to",
        hint: "your own address, to check it arrives (press Enter to skip)",
        optional: true,
        saved: false,
        pattern: /^[^\s@'"]+@[^\s@'"]+\.[^\s@'"]+$/,
        patternHelp: "an email address",
      },
    ],
    fixed: {
      EMAIL_TRANSPORT: "smtp",
      SMTP_HOST: "smtp.resend.com",
      SMTP_PORT: "587",
      SMTP_USER: "resend",
    },
  },
  google_sign_in: {
    id: "google_sign_in",
    menu: {
      title: "Sign in with Google",
      default: 2,
      options: [
        {
          id: "google_sign_in",
          label: "VeoLMS Google sign-in",
          recommended: true,
          soon: "coming soon",
        },
        { id: "google_sign_in", label: "Your own Google app" },
      ],
    },
    title: "Sign in with Google",
    why: "Learners can sign in with their Google account in one tap, instead of waiting for an email code.",
    guide: "https://veolms.org/docs/self-host/google-sign-in",
    steps: (domain) => [
      "Open console.cloud.google.com and create a project (or pick one).",
      "APIs & Services → OAuth consent screen: choose External, fill in the app name and your email, and publish it.",
      "APIs & Services → Credentials → Create credentials → OAuth client ID → Web application.",
      `Authorized JavaScript origins: https://${domain}`,
      `Authorized redirect URIs: https://${domain}/auth/callback`,
      "Create, then copy the Client ID and Client secret.",
    ],
    fields: [
      {
        key: "GOOGLE_CLIENT_ID",
        label: "Google Client ID",
        pattern: /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/,
        patternHelp: "it ends with .apps.googleusercontent.com",
      },
      {
        key: "GOOGLE_CLIENT_SECRET",
        label: "Google Client secret",
        secret: true,
      },
    ],
  },
  storage: {
    id: "storage",
    title: "Video and file storage: VeoLMS Media (recommended)",
    why: "Videos, PDFs and pictures are kept outside the server's disk. VeoLMS Media stores, encodes, protects and streams your course videos, and delivery is included in one monthly price. Building the same on your own costs days of work and per-gigabyte delivery fees.",
    guide: "https://veolms.org/docs/self-host/storage",
    menu: {
      title: "Video streaming and file storage",
      default: 1,
      options: [
        {
          id: "storage",
          label: "VeoLMS Media: video streaming and file storage",
          recommended: true,
          services: ["videos", "files"],
        },
        {
          id: "storage",
          label: "VeoLMS Media: video streaming only",
          services: ["videos"],
        },
        {
          id: "storage",
          label: "VeoLMS Media: file storage only",
          services: ["files"],
        },
        {
          id: "storage_own",
          label:
            "Your own storage (S3-compatible: Cloudflare R2, Amazon S3, Backblaze B2 ...)",
        },
      ],
    },
    steps: () => [
      "Open the link you are shown and approve the connection in your browser.",
      "Paste the 6-digit code from that page. Every setting is filled in for you.",
    ],
    // Filled in by Veo Media (connectFinish), never typed by the creator.
    fields: [
      { key: "VEO_MEDIA_API_URL", label: "Veo Media address" },
      { key: "VEO_MEDIA_API_KEY", label: "API key", secret: true },
      {
        key: "VEO_MEDIA_WEBHOOK_SECRET",
        label: "Webhook secret",
        secret: true,
      },
      { key: "VEO_MEDIA_DELIVERY_URL", label: "Video delivery address" },
      {
        key: "VEO_MEDIA_PLAYBACK_KEY_ID",
        label: "Playback key ID",
        secret: true,
      },
      {
        key: "VEO_MEDIA_PLAYBACK_KEY_SECRET",
        label: "Playback key secret",
        secret: true,
      },
      { key: "STORAGE_ENDPOINT", label: "Storage endpoint" },
      { key: "STORAGE_REGION", label: "Region" },
      { key: "STORAGE_FORCE_PATH_STYLE", label: "Path-style addresses" },
      { key: "STORAGE_BUCKET", label: "Bucket" },
      { key: "STORAGE_ACCESS_KEY_ID", label: "Access key", secret: true },
      { key: "STORAGE_SECRET_ACCESS_KEY", label: "Secret key", secret: true },
      { key: "CDN_URL", label: "File delivery address" },
      { key: "CDN_SIGNING_SECRET", label: "Signing secret", secret: true },
      { key: "CDN_PUBLIC_FOLDERS", label: "Public folders" },
    ],
  },
  storage_own: {
    id: "storage_own",
    title: "Video and file storage: your own bucket",
    why: "Videos, PDFs and pictures are kept in an S3-compatible bucket you own, not on the server's disk. Protected course video streaming from your own bucket needs the VeoLMS delivery service, which is not in the self-hosted package yet.",
    guide: "https://veolms.org/docs/self-host/storage",
    brief:
      "Enter your bucket's details. How to create one: veolms.org/docs/self-host/storage",
    steps: () => [
      "Create a bucket at any S3-compatible service. Cloudflare R2 is cheapest for video (no download fees):",
      "  Cloudflare dashboard → R2 → Create bucket. Then R2 → Manage API tokens → Create API token with Object Read & Write for that bucket.",
      "  It shows an Access Key ID, a Secret Access Key and the endpoint https://<account-id>.r2.cloudflarestorage.com.",
      "Others work too: Amazon S3, Backblaze B2, Wasabi, DigitalOcean Spaces, MinIO.",
    ],
    fields: [
      {
        key: "STORAGE_ENDPOINT",
        label: "Endpoint URL",
        hint: "like https://<account-id>.r2.cloudflarestorage.com",
        pattern: /^https?:\/\/[^\s'"]+$/,
        patternHelp: "a URL starting with https://",
      },
      {
        key: "STORAGE_BUCKET",
        label: "Bucket name",
        pattern: /^[a-z0-9][a-z0-9.-]{1,62}$/,
        patternHelp: "lowercase letters, numbers, dots and dashes",
      },
      { key: "STORAGE_ACCESS_KEY_ID", label: "Access Key ID" },
      {
        key: "STORAGE_SECRET_ACCESS_KEY",
        label: "Secret Access Key",
        secret: true,
      },
      {
        key: "STORAGE_REGION",
        label: "Region",
        defaultValue: () => "auto",
        hint: "auto for Cloudflare R2",
      },
    ],
  },
  payments: {
    id: "payments",
    title: "Payments (Razorpay)",
    why: "Learners pay for courses by UPI, card or net banking; money goes to your Razorpay account.",
    guide: "https://veolms.org/docs/self-host/payments",
    steps: () => [
      "Open dashboard.razorpay.com (finish its account checks for live payments).",
      "Account & Settings → API Keys → Generate Key. Copy the Key ID and Key Secret. Test keys (rzp_test_) work for trying it out.",
      "After saving, you add one webhook in Razorpay; the exact address and secret are shown to you then.",
    ],
    fields: [
      {
        key: "RAZORPAY_KEY_ID",
        label: "Razorpay Key ID",
        pattern: /^rzp_(live|test)_[A-Za-z0-9]+$/,
        patternHelp: "it starts with rzp_live_ or rzp_test_",
      },
      {
        key: "RAZORPAY_KEY_SECRET",
        label: "Razorpay Key Secret",
        secret: true,
      },
    ],
    fixed: { PAYMENTS_REQUIRED: "true" },
  },
  cloudflare_dns: {
    id: "cloudflare_dns",
    title: "Point the domain (Cloudflare)",
    why: "If your domain's DNS is on Cloudflare, the DNS record can be added for you instead of by hand.",
    guide: "https://veolms.org/docs/self-host/cloudflare",
    steps: () => [
      'Cloudflare dashboard → My Profile → API Tokens → Create Token → template "Edit zone DNS".',
      "Zone Resources: Include → Specific zone → your domain. Create, then copy the token.",
      "It is used once, from this computer, and is not saved anywhere.",
    ],
    fields: [
      {
        key: "CLOUDFLARE_TOKEN",
        label: "Cloudflare API token",
        secret: true,
        saved: false,
      },
    ],
  },
};

/** The questions for the creator, checked; returns an error message or null. */
export function checkValue(field: SettingField, value: string): string | null {
  if (!value) return field.optional ? null : `${field.label} is needed.`;
  if (/[\r\n']/.test(value))
    return `${field.label} cannot contain a line break or a ' character.`;
  if (field.pattern && !field.pattern.test(value))
    return `That does not look right: ${field.patternHelp ?? "check it"}.`;
  return null;
}

/** A refusal from Veo Media, or no usable answer (code "unreachable"). */
export class ConnectError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function connectCall(
  step: "start" | "finish" | "confirm",
  body: Record<string, string | boolean | string[]>,
): Promise<any> {
  const base = (
    process.env.VEO_MEDIA_CONNECT_URL || "https://media.veolms.org"
  ).replace(/\/+$/, "");
  let response: Response;
  let answer: any;
  try {
    response = await fetch(`${base}/connect/v1/${step}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 204) return undefined;
    answer = await response.json();
  } catch {
    throw new ConnectError(
      "unreachable",
      `VeoLMS Media (${base}) did not give a proper answer.`,
    );
  }
  if (!response.ok)
    throw new ConnectError(
      String(answer?.error?.code ?? "refused"),
      `VeoLMS Media refused the request (${response.status}).`,
    );
  return answer;
}

export interface ConnectLink {
  id: string;
  secret: string;
  url: string;
  services: MediaService[];
}

/** Like "video streaming and file storage". */
export function serviceNames(services: MediaService[]): string {
  return services
    .map((name) => (name === "videos" ? "video streaming" : "file storage"))
    .join(" and ");
}

/** Asks Veo Media for a link the creator approves in the browser. */
export async function connectStart(
  origin: string,
  services: MediaService[],
): Promise<ConnectLink> {
  const { id, secret, url } =
    (await connectCall("start", { origin, services })) ?? {};
  if (
    typeof id !== "string" ||
    typeof secret !== "string" ||
    !/^https?:\/\//.test(url) ||
    !URL.canParse(url)
  )
    throw new ConnectError(
      "bad_answer",
      "VeoLMS Media did not send a usable link.",
    );
  return { id, secret, url: new URL(url).href, services };
}

/** Whether a chosen service comes with this setting. */
function isConnected(key: string, services: MediaService[]): boolean {
  if (!key.startsWith("VEO_MEDIA_")) return services.includes("files");
  // Files alone need it too: it signs the check that proves the API's keys.
  return services.includes("videos") || key === "VEO_MEDIA_WEBHOOK_SECRET";
}

/** Swaps the approved link and its code for the settings of its services. */
export async function connectFinish(
  link: ConnectLink,
  code: string,
): Promise<{ values: Record<string, string>; project: string }> {
  const answer = await connectCall("finish", {
    id: link.id,
    secret: link.secret,
    code,
  });
  const values: Record<string, string> = {};
  for (const field of FEATURES.storage.fields) {
    if (!isConnected(field.key, link.services)) continue;
    const value: unknown = answer?.values?.[field.key];
    // Names the setting only: its value may be a secret.
    if (typeof value !== "string" || checkValue(field, value))
      throw new ConnectError(
        "bad_answer",
        `VeoLMS Media sent a missing or unusable ${field.key}.`,
      );
    values[field.key] = value;
  }
  const project = String(answer.project?.name ?? "").replace(/\p{Cc}/gu, "");
  return { values, project };
}

/**
 * Settings to save only when there is none yet. Files alone leave a webhook
 * secret that is already there: it may be another project's, which video
 * streaming uses.
 */
export function keptSettings(services: MediaService[]): string[] {
  return services.includes("videos") ? [] : ["VEO_MEDIA_WEBHOOK_SECRET"];
}

/**
 * Tells Veo Media whether the settings were kept: yes turns off this academy's
 * older keys for the link's services, no turns off the ones just made. Never fails the setup: false
 * means Veo Media did not take it.
 */
export async function connectConfirm(
  link: ConnectLink,
  ok: boolean,
): Promise<boolean> {
  const body = { id: link.id, secret: link.secret, ok };
  try {
    await connectCall("confirm", body);
    return true;
  } catch {
    return false;
  }
}

/** Turns off the older keys, trying twice. Returns the line to show when that failed. */
export async function retireOldKeys(link: ConnectLink): Promise<string> {
  if (await connectConfirm(link, true)) return "";
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  if (await connectConfirm(link, true)) return "";
  return "Older keys for this academy could not be turned off. You can remove them under Connected academies on the Storage page of the VeoLMS Media dashboard.";
}

/** Turns off the older keys unless a test failed. Returns the lines to show. */
export async function afterTests(
  failed: string[],
  againCommand: string,
  link?: ConnectLink,
): Promise<string[]> {
  // The older keys are the way back while the new ones do not work.
  const oldKeys =
    link &&
    (failed.length
      ? "Older keys for this academy were left on."
      : await retireOldKeys(link));
  return [
    oldKeys,
    failed.length &&
      `${failed.join(" and ")} did not pass the test, so uploads may not work yet. Your settings are saved. Set it up again with: ${againCommand}`,
  ].filter((line) => typeof line === "string" && line !== "") as string[];
}

/** Non-secret values, for the AI's summary. */
export function publicSummary(
  feature: Feature,
  values: Record<string, string>,
): string {
  return feature.fields
    .filter((field) => field.saved !== false && values[field.key])
    .map(
      (field) =>
        `${field.key}=${field.secret ? "[hidden]" : values[field.key]}`,
    )
    .join(", ");
}

/** Lines only Veo Media's video streaming uses; the API refuses them empty, so they are deleted. */
export const VEO_MEDIA_VIDEO_KEYS = [
  "VEO_MEDIA_API_URL",
  "VEO_MEDIA_API_KEY",
  "VEO_MEDIA_WEBHOOK_SECRET",
  "VEO_MEDIA_DELIVERY_URL",
  "VEO_MEDIA_PLAYBACK_KEY_ID",
  "VEO_MEDIA_PLAYBACK_KEY_SECRET",
];

/** Lines an own bucket does not ask for, wrong once the files leave Veo Media. */
export const VEO_MEDIA_FILE_KEYS = [
  "CDN_URL",
  "CDN_PUBLIC_FOLDERS",
  "STORAGE_FORCE_PATH_STYLE",
];

/** Reads a value from /opt/veolms/.env on the server. */
export async function envValue(shell: Shell, key: string): Promise<string> {
  const found = await shell.execRoot(
    `grep -E '^${key}=' ${VEOLMS_DIR}/.env 2>/dev/null | tail -1 | cut -d= -f2-`,
    { timeoutMs: 15_000 },
  );
  return found.output.trim().replace(/^['"]|['"]$/g, "");
}

/** What the academy uses VeoLMS Media for now, from its settings. */
export async function mediaInUse(
  read: (key: string) => Promise<string>,
): Promise<Record<MediaService, boolean>> {
  const endpoint = await read("STORAGE_ENDPOINT");
  const base = endpoint.match(/^(.+)\/s3\/*$/)?.[1];
  const cdn = (await read("CDN_URL")).replace(/\/+$/, "");
  return {
    videos: Boolean(
      (await read("VEO_MEDIA_API_URL")) && (await read("VEO_MEDIA_API_KEY")),
    ),
    // Not only a set CDN_URL: that may be the owner's own. Up to v0.1.4 this
    // setup asked for the storage address by hand, and for no CDN_URL.
    files:
      /^https:\/\/([\w-]+\.)*media\.veolms\.org(\/|$)/.test(endpoint) ||
      (base !== undefined &&
        cdn === `${base}/f/${await read("STORAGE_BUCKET")}`),
  };
}

/** The storage in use now, if these new settings lead to another one. */
export async function otherStorage(
  read: (key: string) => Promise<string>,
  values: Record<string, string>,
): Promise<string> {
  const bucket = await read("STORAGE_BUCKET");
  const endpoint = (await read("STORAGE_ENDPOINT")).replace(/\/+$/, "");
  if (
    !values.STORAGE_BUCKET ||
    !bucket ||
    (bucket === values.STORAGE_BUCKET &&
      endpoint === values.STORAGE_ENDPOINT?.replace(/\/+$/, ""))
  )
    return "";
  return endpoint ? `${bucket} at ${endpoint}` : bucket;
}

const API_READY_CHECK = `docker compose --env-file .env exec -T api node -e "fetch('http://127.0.0.1:4000/v1/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1`;

/** Email that does not log in would stop sign-in codes arriving, so it is not kept. */
export const EMAIL_FEATURES: FeatureId[] = [
  "email",
  "email_ses",
  "email_resend",
];

/** Puts back the settings from just before the last save, and restarts. */
export async function restoreSettings(ssh: Shell): Promise<string> {
  const script = [
    "set -e",
    `cd ${VEOLMS_DIR}`,
    "[ -f .env.before-settings ] || { echo NO_BACKUP; exit 0; }",
    "cp -p .env.before-settings .env",
    "docker compose --env-file .env up -d --force-recreate api >/dev/null 2>&1",
    "set +e",
    `for i in $(seq 1 40); do if ${API_READY_CHECK}; then echo READY; exit 0; fi; sleep 3; done`,
    "echo NOT_READY",
  ].join("\n");
  const result = await ssh.execRoot(script, { timeoutMs: 240_000 });
  if (result.output.includes("NO_BACKUP"))
    return "There was nothing to put back.";
  return result.output.includes("READY") && !result.output.includes("NOT_READY")
    ? "The earlier settings are back and the academy is answering."
    : "Could not confirm the academy came back: check ./veolms status.";
}

/** Writes settings to .env, restarts the API, and puts the old ones back if it does not come up. */
export async function saveSettings(
  ssh: Shell,
  values: Record<string, string>,
  remove: string[] = [],
  /** Of `values`: keys whose value in .env stays when there is one. */
  keep: string[] = [],
): Promise<{
  ok: boolean;
  /** Not saved, and the earlier settings are certainly the ones in use. */
  restored: boolean;
  detail: string;
}> {
  const lines = Object.entries(values)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const awk = [
    `NR==FNR { i=index($0,"="); if (i>0) { k=substr($0,1,i-1); v[k]=substr($0,i+1); o[++n]=k }; next }`,
    `{ k=$0; sub(/=.*/,"",k); if ($0 ~ /^[A-Z0-9_]+=/ && index(r, " " k " ")) next; if (index(w, " " k " ") && $0 ~ /^[A-Z0-9_]+=["\x27]?[^"\x27]/) { print; d[k]=1; next }; if ((k in v) && $0 ~ /^[A-Z0-9_]+=/) { if (!(k in d)) print k "=" q v[k] q; d[k]=1 } else print }`,
    `END { for (j=1;j<=n;j++) if (!(o[j] in d)) print o[j] "=" q v[o[j]] q }`,
  ].join("\n");
  const ready = API_READY_CHECK;
  const script = [
    "set -e",
    `cd ${VEOLMS_DIR} 2>/dev/null || { echo NOT_INSTALLED; exit 0; }`,
    "[ -f .env ] || { echo NOT_INSTALLED; exit 0; }",
    "umask 077",
    "cp -p .env .env.before-settings",
    `awk -v q="'" -v r=" ${remove.join(" ")} " -v w=" ${keep.join(" ")} " ${shellQuote(awk)} - .env > .env.new`,
    "chmod 600 .env.new && mv .env.new .env",
    // "up" itself fails when migrate refuses the settings: that must restore too.
    "set +e",
    "if docker compose --env-file .env up -d --force-recreate api >/dev/null 2>&1; then",
    `for i in $(seq 1 40); do if ${ready}; then echo READY; exit 0; fi; sleep 3; done`,
    "fi",
    "echo NOT_READY; docker compose --env-file .env logs --no-color --tail=40 migrate api",
    "cp -p .env.before-settings .env && docker compose --env-file .env up -d --force-recreate api >/dev/null 2>&1 && echo RESTORED",
  ].join("\n");
  const result = await ssh.execRoot(script, {
    timeoutMs: 240_000,
    stdin: `${lines}\n`,
  });
  if (result.output.includes("NOT_INSTALLED"))
    return {
      ok: false,
      restored: true,
      detail: "VeoLMS is not installed on this server yet.",
    };
  if (result.output.includes("READY") && !result.output.includes("NOT_READY"))
    return {
      ok: true,
      restored: false,
      detail: "Saved; the academy restarted and is answering.",
    };
  // A line of its own, so nothing in the API's log can look like it.
  const restored = /^RESTORED$/m.test(result.output);
  return {
    ok: false,
    restored,
    detail: `Saved, but the academy did not come back up, so the earlier settings were put back${restored ? "" : " (check this: the restore may not have finished)"}. Log:\n${redact(result.output).slice(-4000)}`,
  };
}

/**
 * Whether the published website was built for this media address. Null when the
 * web server cannot tell. No stamp means that a build stopped half-way.
 */
export async function websiteIsFor(
  ssh: Shell,
  cdnUrl: string,
): Promise<boolean | null> {
  const { output } = await ssh.execRoot(
    `cd ${VEOLMS_DIR} && docker compose --env-file .env exec -T caddy sh -c 'echo STAMP; cat /srv/web/.built-for' 2>/dev/null`,
    { timeoutMs: 30_000 },
  );
  const stamp = output.match(/^STAMP\n([^]*)$/)?.[1];
  return stamp === undefined
    ? null
    : stamp.trim().endsWith(`-${cdnUrl || "/cdn"}`);
}

/** Builds the website again: the media address (CDN_URL) is part of its files. */
export async function rebuildWebsite(
  ssh: Shell,
): Promise<{ ok: boolean; detail: string }> {
  const result = await ssh.execRoot(
    `cd ${VEOLMS_DIR} && bash ./veolms rebuild-web`,
    { timeoutMs: 1_800_000 },
  );
  if (result.code === 0) return { ok: true, detail: "Website rebuilt." };
  return {
    ok: false,
    detail: `Settings: saved and in use.\nWebsite: NOT published, the rebuild failed. The website from before still uses the old media address, so pictures and videos may not show.\nPublish it with: cd ${VEOLMS_DIR} && ./veolms rebuild-web\nEnd of its log:\n${redact(result.output).trim().slice(-1500)}`,
  };
}

/** Runs a check inside the API container (it has the libraries and the settings). */
async function inApi(
  ssh: Shell,
  script: string,
  options: { workdir?: string; env?: Record<string, string> } = {},
) {
  const env = Object.entries(options.env ?? {})
    .map(([key, value]) => `-e ${key}=${shellQuote(value)}`)
    .join(" ");
  const command = `cd ${VEOLMS_DIR} && docker compose --env-file .env exec -T ${env} ${options.workdir ? `-w ${options.workdir}` : ""} api node -e ${shellQuote(script)}`;
  const result = await ssh.execRoot(command, { timeoutMs: 90_000 });
  return redact(result.output).trim();
}

/** Writes and deletes a file in the bucket. Needs packages/storage as its folder. */
export const STORAGE_TEST = `
const s3 = require("@aws-sdk/client-s3");
const client = new s3.S3Client({ endpoint: process.env.STORAGE_ENDPOINT, region: process.env.STORAGE_REGION || "auto", forcePathStyle: process.env.STORAGE_FORCE_PATH_STYLE === "true", credentials: { accessKeyId: process.env.STORAGE_ACCESS_KEY_ID, secretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY } });
const Key = "veolms-check/" + Date.now() + ".txt";
(async () => {
  try {
    await client.send(new s3.PutObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key, Body: "ok" }));
    await client.send(new s3.DeleteObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key }));
    console.log("TEST_OK wrote and deleted a test file in the bucket");
  } catch (e) { console.log("TEST_FAILED the bucket refused a test file: " + (e.name || "") + " " + e.message); }
})();`;

/** Asks Veo Media whether it takes the API key in use. */
export const VIDEO_TEST = `
fetch(process.env.VEO_MEDIA_API_URL.replace(/[/]+$/, "") + "/v1/project", { headers: { authorization: "Bearer " + process.env.VEO_MEDIA_API_KEY }, signal: AbortSignal.timeout(20000) })
  .then((r) => console.log(r.ok ? "TEST_OK VeoLMS Media accepted the API key" : "TEST_FAILED VeoLMS Media refused the API key (" + r.status + ")"))
  .catch((e) => console.log("TEST_FAILED could not reach VeoLMS Media: " + e.message));`;

export function testVideos(ssh: Shell): Promise<string> {
  return inApi(ssh, VIDEO_TEST);
}

/** Proves the saved settings work. Returns a line for the AI. */
export async function testFeature(
  ssh: Shell,
  feature: FeatureId,
  values: Record<string, string>,
): Promise<string> {
  switch (feature) {
    case "email":
    case "email_ses":
    case "email_resend": {
      const script = `
const nodemailer = require("nodemailer");
const port = Number(process.env.SMTP_PORT);
const mail = nodemailer.createTransport({ host: process.env.SMTP_HOST, port, secure: port === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
(async () => {
  try { await mail.verify(); } catch (e) { console.log("TEST_FAILED could not log in to the SMTP server: " + e.message); return; }
  if (!process.env.TEST_TO) { console.log("TEST_OK logged in to the SMTP server"); return; }
  try {
    await mail.sendMail({ from: process.env.EMAIL_FROM, to: process.env.TEST_TO, subject: "VeoLMS email works", text: "This test email from your academy arrived, so learners will get their sign-in codes." });
    console.log("TEST_OK logged in and sent a test email to " + process.env.TEST_TO + " (ask the creator to check it arrived, also in spam)");
  } catch (e) { console.log("TEST_FAILED logged in, but sending failed: " + e.message); }
})();`;
      return inApi(ssh, script, {
        env: values.TEST_TO ? { TEST_TO: values.TEST_TO } : {},
      });
    }
    case "storage":
    case "storage_own":
      return inApi(ssh, STORAGE_TEST, { workdir: "/app/packages/storage" });
    case "payments": {
      const script = `
const auth = Buffer.from(process.env.RAZORPAY_KEY_ID + ":" + process.env.RAZORPAY_KEY_SECRET).toString("base64");
fetch("https://api.razorpay.com/v1/payments?count=1", { headers: { authorization: "Basic " + auth } })
  .then((r) => console.log(r.ok ? "TEST_OK Razorpay accepted the keys" : "TEST_FAILED Razorpay refused the keys (" + r.status + ")"))
  .catch((e) => console.log("TEST_FAILED could not reach Razorpay: " + e.message));`;
      return inApi(ssh, script);
    }
    case "google_sign_in":
      return "TEST_OK the Client ID has the right form. The real test is signing in with Google on the academy.";
    case "cloudflare_dns":
      return "";
  }
}

/** A random secret: the Razorpay webhook, or signing links to files. */
export function newSecret(): string {
  return randomBytes(24).toString("base64url");
}

/** Adds or updates the A record for the domain at Cloudflare, from this computer. */
export async function cloudflareDns(
  token: string,
  domain: string,
  ip: string,
): Promise<string> {
  const api = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4${path}`,
      {
        ...init,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        signal: AbortSignal.timeout(20_000),
      },
    );
    const body = (await response.json()) as {
      success: boolean;
      result: any;
      errors?: Array<{ message: string }>;
    };
    if (!body.success)
      throw new Error(
        `Cloudflare said: ${body.errors?.map((error) => error.message).join("; ") || response.status}`,
      );
    return body.result;
  };
  const labels = domain.split(".");
  let zone: { id: string; name: string } | undefined;
  for (let start = 0; start < labels.length - 1 && !zone; start++) {
    const zones = (await api(
      `/zones?name=${encodeURIComponent(labels.slice(start).join("."))}`,
    )) as Array<{ id: string; name: string }>;
    zone = zones[0];
  }
  if (!zone)
    throw new Error(
      `This token cannot see a Cloudflare zone for ${domain}. Give it "Edit zone DNS" on that domain.`,
    );
  const records = (await api(
    `/zones/${zone.id}/dns_records?type=A&name=${encodeURIComponent(domain)}`,
  )) as Array<{ id: string; content: string; proxied: boolean }>;
  // DNS only (grey cloud): the server gets its own HTTPS certificate first.
  const record = {
    type: "A",
    name: domain,
    content: ip,
    ttl: 60,
    proxied: false,
    comment: "VeoLMS",
  };
  let action: string;
  if (records[0]) {
    await api(`/zones/${zone.id}/dns_records/${records[0].id}`, {
      method: "PATCH",
      body: JSON.stringify(record),
    });
    action =
      records[0].content === ip && !records[0].proxied
        ? "already pointed here; left as is"
        : `changed from ${records[0].content}${records[0].proxied ? " (proxied)" : ""}`;
    for (const extra of records.slice(1))
      await api(`/zones/${zone.id}/dns_records/${extra.id}`, {
        method: "DELETE",
      });
  } else {
    await api(`/zones/${zone.id}/dns_records`, {
      method: "POST",
      body: JSON.stringify(record),
    });
    action = "added";
  }
  const v6 = (await api(
    `/zones/${zone.id}/dns_records?type=AAAA&name=${encodeURIComponent(domain)}`,
  )) as unknown[];
  return `A record ${domain} → ${ip} (DNS only) ${action} in the Cloudflare zone ${zone.name}.${v6.length ? " There are also AAAA (IPv6) records for it; if they are not this server, the creator should delete them." : ""}`;
}
