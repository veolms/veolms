import { z } from "zod";

const booleanEnvironmentValueSchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

/** A comma-separated list of country calling codes, such as "+91,+1". */
const countryCallingCodesSchema = z
  .string()
  .optional()
  .transform((value, context) => {
    const codes = (value ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (codes.some((code) => !/^\+[1-9]\d{0,3}$/u.test(code))) {
      context.addIssue({
        code: "custom",
        message:
          'Expected a comma-separated list of country calling codes such as "+91,+1".',
      });
      return z.NEVER;
    }
    return codes;
  });

const notificationRetryScheduleSchema = z
  .string()
  .default("60,300,1800,7200")
  .transform((value, context) => {
    const parsed = value.split(",").map((part) => Number(part.trim()));
    if (
      parsed.length === 0 ||
      parsed.some((item) => !Number.isInteger(item) || item <= 0)
    ) {
      context.addIssue({
        code: "custom",
        message: "Expected a comma-separated list of positive integers.",
      });
      return z.NEVER;
    }
    return parsed;
  });

const cdnUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => {
    if (value !== "/" && /^\/(?!\/)[^\s?#]*$/u.test(value)) return true;
    try {
      const url = new URL(value);
      return (
        (url.protocol === "http:" || url.protocol === "https:") &&
        !url.search &&
        !url.hash
      );
    } catch {
      return false;
    }
  }, "CDN URL must be an absolute HTTP(S) URL or a root-relative path such as /cdn")
  .transform((value) => value.replace(/\/+$/u, "") || "/");

/**
 * Seconds before another one-time code can be sent to the same email address
 * or mobile number. One setting on purpose: the API enforces it and the login
 * form counts it down, and the two must not disagree.
 */
const otpResendCooldownSecondsSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(3600)
  .default(60);

/**
 * "IN:razorpay,*:dodo": the gateway a checkout opens, by the buyer's
 * country. Parsed into pairs in the order written; "*" is any country.
 */
const paymentGatewayByCountrySchema = (defaultValue: string) =>
  z
    .string()
    .default(defaultValue)
    .transform((value, context) => {
      const pairs: Array<{ country: string; provider: string }> = [];
      for (const part of value.split(",")) {
        if (!part.trim()) continue;
        const match = /^\s*(\*|[A-Za-z]{2})\s*:\s*([a-z][a-z0-9_]*)\s*$/u.exec(
          part,
        );
        if (!match) {
          context.addIssue({
            code: "custom",
            message: `Expected country:gateway pairs such as "IN:razorpay,*:dodo"; "${part.trim()}" is not one.`,
          });
          return z.NEVER;
        }
        pairs.push({ country: match[1]!.toUpperCase(), provider: match[2]! });
      }
      return pairs;
    });

const folderListSchema = (defaultValue: string) =>
  z
    .string()
    .default(defaultValue)
    .transform((value) =>
      value
        .split(",")
        .map((part) => part.trim().replace(/^\/+|\/+$/gu, ""))
        .filter(Boolean),
    );

const optionalNonEmptyStringSchema = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  });

const keyPrefixListSchema = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? "")
      .split(",")
      .map((part) => part.trim().replace(/^\/+/gu, ""))
      .filter(Boolean),
  );

/**
 * Live servers for live classes (LiveKit), as JSON: [{ id, wsUrl, apiUrl,
 * apiKey, apiSecret, seats }]. wsUrl is what browsers connect to; apiUrl is
 * how this API reaches the server (private network). seats: live seats the
 * server can carry at once, over all its rooms. Unset or []: live classes
 * are off.
 */
const liveNodesSchema = z
  .string()
  .optional()
  .transform((value, context) => {
    if (!value || !value.trim()) return [];
    try {
      return JSON.parse(value) as unknown;
    } catch {
      context.addIssue({ code: "custom", message: "LIVE_NODES must be JSON" });
      return z.NEVER;
    }
  })
  .pipe(
    z.array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]{1,32}$/),
        wsUrl: z.string().url(),
        apiUrl: z.string().url(),
        apiKey: z.string().min(3),
        apiSecret: z.string().min(32),
        seats: z.number().int().min(1).max(10_000),
      }),
    ),
  );

const serverConfigSchema = z.object({
  DATABASE_URL: z
    .string()
    .default("postgresql://veolms:veolms@localhost:5433/veolms"),
  API_HOST: z.string().min(1).default("127.0.0.1"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  /**
   * Set to `production` on a live deployment that keeps `NODE_ENV` at
   * `development` (some do, on purpose). It turns on the protections that
   * otherwise depend on `NODE_ENV=production`: the API refuses to start
   * with a development-only sign-in switch or a placeholder secret, the
   * development-only switches are ignored, and browsers on private-network
   * or localhost origins get no access. Nothing else about the process
   * changes. `NODE_ENV=production` implies it.
   *
   * `test` names a test site that runs as production does
   * (`NODE_ENV=production`): a site people try changes on before they are
   * released, with no real learners. Every production protection stays on
   * except two conveniences testers need, which production refuses to start
   * with: a shared test account may be staff (TEST_LOGIN_STAFF_ALLOWED) and
   * staff may skip the second sign-in step (SKIP_ADMIN_MFA). Never set it on
   * a site with real accounts.
   */
  DEPLOYMENT: z.enum(["development", "production", "test"]).optional(),
  API_DEV_PRETTY_LOGS: booleanEnvironmentValueSchema.default(true),
  API_DOCS_ENABLED: booleanEnvironmentValueSchema.default(true),
  /**
   * Development aid: every API call waits this many milliseconds before it
   * is handled, to see how the app behaves on a slow connection. Ignored
   * when `NODE_ENV` is `production`.
   */
  API_RESPONSE_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(0),
  API_PUBLIC_URL: z.string().optional(),
  /**
   * Whether the course overview carries every lesson's description. The
   * lesson page reads the open lesson's description from its own endpoint
   * and only falls back to the overview's. Set to false once no browser is
   * still running a web build from before that endpoint: each lesson then
   * goes out with a null description, and the overview shrinks by the size
   * of all of them. The editor is not affected, nor is a visitor's overview,
   * the public curriculum lesson pages are built from.
   */
  COURSE_OVERVIEW_LESSON_DESCRIPTIONS:
    booleanEnvironmentValueSchema.default(true),
  COURSE_STATIC_REFRESH_GITHUB_TOKEN: z.string().optional(),
  COURSE_STATIC_REFRESH_REPOSITORY: z.string().optional(),
  COURSE_STATIC_REFRESH_REF: z.string().min(1).default("development"),
  COURSE_STATIC_REFRESH_WORKFLOW: z
    .string()
    .min(1)
    .default("refresh-cloudflare-course-pages.yml"),
  TRUST_PROXY: z
    .string()
    .default("false")
    .transform((val) => {
      const trimmed = val.trim().toLowerCase();
      if (trimmed === "true") return true;
      if (trimmed === "false") return false;
      const num = Number(trimmed);
      if (Number.isFinite(num) && Number.isInteger(num) && num > 0) {
        return num;
      }
      if (trimmed.includes(",")) {
        return trimmed.split(",").map((s) => s.trim());
      }
      return val.trim();
    }),

  // Auth Configs
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters")
    .default("default_session_secret_at_least_32_chars_long"),
  SESSION_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
  /**
   * How much a learner may upload to discussions and notes in any 24 hours,
   * in megabytes. One file is capped at 50 MB separately. 0 means no limit.
   */
  DISCUSSION_UPLOAD_DAILY_QUOTA_MB: z.coerce
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .default(500),
  /**
   * The same allowance for accounts with any role beyond student
   * (instructors, administrators), who post teaching material. 0 means no
   * limit.
   */
  DISCUSSION_UPLOAD_DAILY_QUOTA_STAFF_MB: z.coerce
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .default(5000),
  /**
   * Days an upload that was never attached to a post is kept before the
   * retention job may remove it.
   */
  DISCUSSION_UPLOAD_ORPHAN_RETENTION_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .max(3650)
    .default(7),
  /**
   * How often, in hours, the API itself removes those uploads (the same
   * work as `purge:discussion-uploads -- --apply`). 0, the default, leaves
   * it off: nothing is removed unless an operator turns this on or runs the
   * script. At most a week.
   */
  DISCUSSION_UPLOAD_PURGE_INTERVAL_HOURS: z.coerce
    .number()
    .int()
    .min(0)
    .max(168)
    .default(0),
  /**
   * How often, in minutes, learners' storage counts are recomputed from
   * their files: people who uploaded in the last two days on each run, and
   * everyone once a day. The counts are kept up to date as files come and
   * go; this only lowers one an unsent upload left high once it expired.
   * 0 turns it off.
   */
  STORAGE_RECOUNT_INTERVAL_MINUTES: z.coerce
    .number()
    .int()
    .min(0)
    .max(24 * 60)
    .default(60),
  /**
   * TTL (ms) for what is cached per signed-in user: the sign-in itself, the
   * roles behind permission checks, the side navigation. Revocation, role
   * and MFA changes clear them in every process at once (the cache bus);
   * this bounds only a change the bus did not carry (a lost message, a
   * write outside the API that does not publish). A process that does not
   * hear the others keeps nothing longer than 30 s, whatever this says.
   * 0 disables them.
   */
  SESSION_AUTH_CACHE_TTL_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(300_000)
    .default(300_000),
  /**
   * Seconds a page waits, while a video plays, between two lesson progress
   * batches (pauses, a lesson's end and leaving the page send at once). The
   * batches are the API's most frequent write; raising this during a load
   * spike slows every open page down within one interval, with a reload
   * of the API and no deploy.
   */
  LEARNING_PROGRESS_SYNC_SECONDS: z.coerce
    .number()
    .int()
    .min(15)
    .max(600)
    .default(60),
  /**
   * Player changes to turn off, comma-separated (`PLAYER_SWITCHES` in
   * @veolms/contracts): after a reload of the API lessons play as before that
   * change, with no release; who gets it when is in docs/operations.md.
   * Unknown names are ignored.
   */
  PLAYER_SWITCHES_OFF: folderListSchema(""),
  /**
   * When this server says it is full on GET /v1/ready/capacity, so the
   * proxy in front of it sends new requests to another server: the whole
   * machine's CPU in use (Postgres included, over 5 s), in percent. It says
   * it has room again only below CAPACITY_CPU_ROOM_PERCENT, so it does not
   * flip on and off. Lower both on the database's boss, whose CPU is also
   * the database's.
   */
  CAPACITY_CPU_FULL_PERCENT: z.coerce
    .number()
    .int()
    .min(10)
    .max(100)
    .default(80),
  CAPACITY_CPU_ROOM_PERCENT: z.coerce
    .number()
    .int()
    .min(5)
    .max(100)
    .default(65),
  /** The same for the machine's memory in use (not counting reclaimable cache). */
  CAPACITY_MEMORY_FULL_PERCENT: z.coerce
    .number()
    .int()
    .min(10)
    .max(100)
    .default(85),
  CAPACITY_MEMORY_ROOM_PERCENT: z.coerce
    .number()
    .int()
    .min(5)
    .max(100)
    .default(75),
  /**
   * While this file exists the server says it is full, so traffic moves
   * away before a deploy or maintenance restarts it (create it, wait a few
   * seconds, restart, remove it). Unset: no drain file.
   */
  CAPACITY_DRAIN_FILE: z.string().min(1).optional(),
  /**
   * TTL for the process-local cache of a course as every visitor sees it
   * (the signed-out overview, the public curriculum and its version), in
   * ms. A change made through the API clears that course at once in the
   * process that made it; other instances, and writes from the CLI or a
   * background job, are seen when the entry expires. At most 30 s so a
   * signed thumbnail URL in a cached answer (valid for at least 60 s, see
   * CDN_TOKEN_TTL_SECONDS) is never handed out expired. 0 disables it.
   */
  COURSE_CACHE_TTL_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(30_000)
    .default(30_000),
  /**
   * Master switch for every process-local cache built on api-core's
   * `createCache`. Off, every read goes to the database: for diagnosing a
   * suspected stale answer without a deploy.
   */
  CACHE_ENABLED: booleanEnvironmentValueSchema.default(true),
  /**
   * Where per-route rate limits count requests. `database`: one count for
   * all API processes and servers (an unlogged Postgres table), falling
   * back to the process's own memory while the database cannot answer.
   * `memory`: each process counts on its own, so with N processes a client
   * gets about N times the limit.
   */
  RATE_LIMIT_STORE: z.enum(["database", "memory"]).default("database"),
  /**
   * API processes on all servers together, at most. While the database does
   * not answer, each process allows a sign-in route only its share of the
   * limit (at least one request), so the limit still holds across them.
   */
  RATE_LIMIT_PROCESSES: z.coerce.number().int().min(1).max(1_000).default(6),
  /**
   * Tells the other API processes when cached data changes (Postgres
   * LISTEN/NOTIFY, one extra connection per process), so a write made in one
   * process is not served stale by another until its TTL runs out. Needs a
   * direct connection: LISTEN does not work through a transaction-mode
   * pooler. Off, other processes see a change when their entry expires.
   */
  CACHE_BUS_ENABLED: booleanEnvironmentValueSchema.default(true),
  /**
   * Runs the notification outbox/email processor inside the API process.
   * Nothing in the repository schedules the standalone worker scripts, so
   * without this, notifications and emails are only delivered if ops runs
   * `notifications:watch` by hand. SKIP LOCKED claiming + lease fencing
   * make it safe alongside any number of replicas or a dedicated worker;
   * set to false when a dedicated worker process is preferred.
   */
  NOTIFICATION_INLINE_WORKER: booleanEnvironmentValueSchema.default(true),
  NOTIFICATION_INLINE_INTERVAL_SECONDS: z.coerce
    .number()
    .int()
    .min(1)
    .max(300)
    .default(5),
  /** Webhooks (docs/webhooks.md). Off: nothing is recorded or sent. */
  OUTGOING_WEBHOOKS_ENABLED: booleanEnvironmentValueSchema.default(true),
  /**
   * How often this process looks for webhook messages to send. 0: it
   * records them and leaves sending to other processes.
   */
  OUTGOING_WEBHOOKS_INTERVAL_SECONDS: z.coerce
    .number()
    .int()
    .min(0)
    .max(300)
    .default(5),
  /**
   * Lets webhooks go to private addresses, over http and to any port: for
   * an n8n of your own on a private network. Never to metadata addresses.
   */
  OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK:
    booleanEnvironmentValueSchema.default(false),
  /**
   * Interval for the one-line ops gauge (pool saturation, webhook/outbox
   * queue depths, email backlog) in the API log. 0 disables it.
   */
  OPS_HEARTBEAT_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),
  MFA_ENCRYPTION_KEY: z
    .string()
    .min(32, "MFA_ENCRYPTION_KEY must be at least 32 characters")
    .default("default_mfa_encryption_key_at_least_32_chars_long"),
  WEB_URL: z.url().default("http://localhost:3000"),
  /**
   * Short links (docs/short-links.md). The address the website Worker reads
   * a link from, exactly as it asks for it (its `LINKS_API_URL` plus
   * `/links/resolve`), for example
   * `https://api.example.com/v1/links/resolve`. With a Cloudflare zone and a
   * token that may purge its cache, the edge keeps each answer for a day and
   * the API purges it when the link changes; without them, for 60 seconds.
   */
  SHORT_LINKS_RESOLVE_URL: z.url().optional(),
  /**
   * The key the website Worker sends with each visit it reports
   * (`POST /links/visits`, header `x-veolms-links-key`); the same value is
   * the Worker secret `LINKS_VISIT_KEY`. With it set, a report without the
   * key is refused, so only a visit the Worker answered is counted. Without
   * it every report is counted, as before the key existed: anyone can then
   * raise a link's visit count.
   */
  SHORT_LINKS_VISIT_KEY: z.string().trim().min(32).optional(),
  CLOUDFLARE_ZONE_ID: z.string().trim().min(1).optional(),
  CLOUDFLARE_CACHE_PURGE_TOKEN: z.string().trim().min(1).optional(),
  SETUP_TOKEN: z.string().default("veo_setup_token_123"),
  /**
   * The VeoLMS sign-in service. The installer's "sign in with Google" link for
   * the first administrator goes through it. Empty turns the link off.
   */
  VEOLMS_ID_URL: z.url().optional(),

  // WebAuthn Passkeys Config
  RP_ID: z.string().optional(),
  /**
   * The academy's name, as passkey prompts, authenticator apps, text
   * messages and notices show it, and as emails show it until the academy
   * has its own name (set during setup, changed in the admin settings).
   */
  ACADEMY_NAME: z.string().trim().optional(),
  /**
   * The former name of ACADEMY_NAME ("relying party name", the passkey
   * standard's term). Still read when ACADEMY_NAME is not set.
   * @deprecated Set ACADEMY_NAME.
   */
  RP_NAME: z.string().trim().optional(),
  /**
   * The academy's LinkedIn company page id (the number in its admin URL).
   * With it, "Add to LinkedIn profile" on a certificate links the entry to
   * the company page and shows its logo; without it, the academy's name is
   * sent as plain text.
   */
  CERTIFICATE_LINKEDIN_ORGANIZATION_ID: z
    .string()
    .trim()
    .regex(/^\d+$/u)
    .optional(),
  WEBAUTHN_ORIGINS: z.string().optional(),
  CORS_ORIGINS: z.string().optional(),

  // TOTP Configuration
  TOTP_STEP_SECONDS: z.coerce.number().int().min(1).default(30),
  TOTP_BACKWARD_STEPS: z.coerce.number().int().min(0).default(1),
  TOTP_FORWARD_STEPS: z.coerce.number().int().min(0).default(0),

  // One-time passcodes
  OTP_RESEND_COOLDOWN_SECONDS: otpResendCooldownSecondsSchema,
  /**
   * How long a sign-in or verification code can be used, in minutes. Quoted
   * in the code's email and text, and told to the web with each send so the
   * sign-in screen knows when the code in the inbox stops working.
   */
  OTP_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
  /**
   * Whether a learner must have verified a mobile number before buying or
   * enrolling in a course. Sign-up asks only for an email, so the number is
   * asked for at the first enrolment. Needs a working SMS provider; off by
   * default for an academy without one.
   */
  REQUIRE_VERIFIED_PHONE_FOR_ENROLLMENT:
    booleanEnvironmentValueSchema.default(false),
  /**
   * Codes one network address may request in any ten minutes, across every
   * destination. Counted in the database, so it holds across API instances.
   * Many learners can share one address (a campus, an office); raise it for
   * such an audience. 0 turns the limit off.
   */
  OTP_IP_WINDOW_LIMIT: z.coerce.number().int().min(0).max(100_000).default(50),
  /**
   * Different addresses and numbers with no account that one network
   * address may send a sign-up code to in a day. Bounds using the platform
   * to send mail or texts to strangers. 0 turns the limit off.
   */
  OTP_IP_DAILY_SIGNUP_LIMIT: z.coerce
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .default(200),

  /**
   * Shared test accounts that sign in with a fixed code instead of an emailed
   * one, as comma-separated `email:code` pairs (for example
   * "tester1@example.com:482913,tester2@example.com:771204"). Anyone who
   * knows a pair can sign in as that account, so list only addresses kept
   * for testing. Unset disables the feature.
   */
  TEST_LOGIN_ACCOUNTS: z
    .string()
    .optional()
    .transform((value, context) => {
      const accounts = new Map<string, string>();
      const pairs = (value ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
      for (const pair of pairs) {
        const separator = pair.lastIndexOf(":");
        const email = pair.slice(0, separator).trim().toLowerCase();
        const code = pair.slice(separator + 1).trim();
        if (
          separator < 1 ||
          !z.email().safeParse(email).success ||
          !/^\d{6}$/u.test(code) ||
          accounts.has(email)
        ) {
          context.addIssue({
            code: "custom",
            message:
              'Expected comma-separated "email:code" pairs with a six-digit code and no repeated email, such as "tester1@example.com:482913".',
          });
          return z.NEVER;
        }
        accounts.set(email, code);
      }
      return accounts;
    }),

  /**
   * Local development only: every sign-in, email and phone verification
   * code is this six-digit code (for example "123456"), and none is emailed
   * or texted; the send limits do not apply either. Any account, staff
   * included, signs in with it, so it is honoured only when `NODE_ENV` is
   * `development` and the API refuses to start in production with it set.
   * Unset (the default) sends real codes as usual.
   */
  LOCAL_FIXED_OTP: z
    .string()
    .regex(/^\d{6}$/u, "Expected a six-digit code, such as 123456.")
    .optional(),

  /**
   * Local development only: every account may leave any course it is
   * enrolled in, bought ones included, as an admin or a shared test account
   * may (no money is returned, the order is left as it is, and the course's
   * progress is cleared), so a purchase can be tried again. Honoured only
   * when `NODE_ENV` is `development`, and the API refuses to start in
   * production with it set.
   */
  LOCAL_ANY_COURSE_UNENROLL: booleanEnvironmentValueSchema.default(false),

  /**
   * Development only: the shared test accounts (TEST_LOGIN_ACCOUNTS) may be
   * staff, so a demo admin on a development server signs in with its fixed
   * code. Without it a listed account holding any role other than student
   * gets an emailed code instead. Honoured only when `NODE_ENV` is
   * `development`, and the API refuses to start in production with it set.
   */
  TEST_LOGIN_STAFF_ALLOWED: booleanEnvironmentValueSchema.default(false),

  /**
   * Enables the `mock_<email>` OAuth short-circuit, which skips both the
   * provider round-trip and the state/CSRF check. Requires `NODE_ENV` to be
   * `development` as well, so it can never be switched on in a deployed
   * environment by setting a single variable.
   */
  OAUTH_ALLOW_MOCK_CODES: booleanEnvironmentValueSchema.default(false),

  /**
   * When enabled (true), MFA enforcement, step-up challenges, and mandatory
   * MFA enrollment are skipped for every staff account: admins, instructors
   * and all team roles, custom ones included. Students are unaffected. For
   * development and testing; keep it false in production.
   */
  SKIP_ADMIN_MFA: booleanEnvironmentValueSchema.default(false),

  // OAuth Keys
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),

  // Email Delivery
  EMAIL_FROM: z.string().min(1).default("noreply@veolms.org"),
  SMTP_HOST: z.string().min(1).default("localhost"),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  /**
   * Selects how outbound mail leaves the process. `console` renders the message
   * to the logger and dispatches nothing, which is what local development wants
   * when no mail server is reachable. Left unset, `resolveEmailTransport`
   * derives a sensible value from `NODE_ENV` and `SMTP_HOST`.
   */
  EMAIL_TRANSPORT: z.enum(["smtp", "console"]).optional(),
  /**
   * Where replies to platform mail go: a mailbox someone reads. Without it,
   * replies go to EMAIL_FROM.
   */
  EMAIL_REPLY_TO: z.email().optional(),
  /**
   * Messages per second the SMTP provider accepts from one process. The
   * worker never sends faster, whatever is queued.
   */
  EMAIL_RATE_PER_SECOND: z.coerce.number().int().min(1).max(100).default(5),
  /**
   * The address emails reach the API at (https://api.example.com), for
   * links that must hit the API itself, such as one-click unsubscribe.
   * Unset, WEB_URL/api is assumed.
   */
  EMAIL_API_URL: z.url().optional(),
  /**
   * Amazon SES: the configuration set that reports delivered, bounced and
   * spam for marketing emails, and the SNS topic it reports to. Without
   * them those numbers are not shown.
   */
  EMAIL_SES_CONFIGURATION_SET: z.string().min(1).max(64).optional(),
  EMAIL_SES_TOPIC_ARN: z.string().startsWith("arn:aws").optional(),

  // Notification outbox and email worker
  NOTIFICATION_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
  NOTIFICATION_LEASE_SECONDS: z.coerce.number().int().min(30).default(300),
  NOTIFICATION_OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),
  NOTIFICATION_EMAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),
  NOTIFICATION_RETRY_SECONDS: notificationRetryScheduleSchema,
  NOTIFICATION_OUTBOX_RETENTION_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .default(30),
  /**
   * Emails notifications that go to everyone in a course (a course published,
   * a quiz assigned). Off, they still appear in-app but send no email: one
   * such event mails thousands of people at once, and a burst like that gets
   * the sending domain rate-limited by Gmail, delaying sign-in codes too.
   */
  NOTIFICATION_COURSE_WIDE_EMAIL: booleanEnvironmentValueSchema.default(true),
  /**
   * Bulk-lane emails (course-wide notices, reminders) sent per worker cycle.
   * Transactional mail is never capped. 20 every 5 seconds is ~14,000 an
   * hour, under what most providers allow a new sending domain.
   */
  NOTIFICATION_BULK_PER_CYCLE: z.coerce
    .number()
    .int()
    .min(0)
    .max(500)
    .default(20),
  /**
   * Marketing emails (creator-features/34) sent per worker cycle, after the
   * queued notices and under the same sender lock. 20 every 5 seconds is
   * ~14,000 an hour; 0 stops marketing sends without losing the queue.
   */
  MARKETING_EMAILS_PER_CYCLE: z.coerce
    .number()
    .int()
    .min(0)
    .max(500)
    .default(20),
  /**
   * How long a lane rests after the provider throttles us or refuses a
   * message for policy, before the worker tries that lane again.
   */
  NOTIFICATION_THROTTLE_PAUSE_SECONDS: z.coerce
    .number()
    .int()
    .min(30)
    .max(86_400)
    .default(900),
  /**
   * Serves GET /notifications/stream, a Server-Sent Events stream that tells
   * a signed-in browser the moment its notifications change, so the badge
   * and list refresh without waiting for the next poll. Off, the endpoint
   * answers 503 and the web app falls back to polling every 2 minutes.
   */
  NOTIFICATION_STREAM_ENABLED: booleanEnvironmentValueSchema.default(true),
  /**
   * Open notification streams one user may hold on one API process (one
   * per browser tab). Beyond it the stream is refused and that tab polls.
   */
  NOTIFICATION_STREAM_MAX_PER_USER: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .default(8),

  // Mobile push (Firebase Cloud Messaging)
  /**
   * Sends phone pushes for notifications and chat messages. Off, nothing is
   * queued or sent; phones keep registering, so turning it on later works.
   */
  PUSH_ENABLED: booleanEnvironmentValueSchema.default(true),
  /**
   * The apps that may receive pushes and the Firebase key each is sent
   * with, as JSON: `[{"applicationId":"com.procodrr.app",
   * "serviceAccountPath":"/etc/veolms-api/fcm-procodrr.json"}]`. Instead of
   * a path, `"serviceAccountBase64"` holds the key file itself. A phone
   * whose app is not listed cannot register. Unset: push is off.
   */
  PUSH_APPS: z.string().trim().optional(),
  /**
   * The HTTP v1 message field the install is named in. Firebase now uses
   * `fid`; `token` (deprecated) also accepts a Firebase Installation ID
   * during the transition, so it is the fallback if `fid` is refused.
   */
  PUSH_TARGET_FIELD: z.enum(["fid", "token"]).default("fid"),
  /** Firebase's address; changed only to test against a local stand-in. */
  PUSH_FCM_ENDPOINT: z.url().default("https://fcm.googleapis.com"),
  /** Sends per push before it is marked failed. */
  PUSH_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  /** Pushes sent at the same time by one worker. */
  PUSH_SEND_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(16),
  /** Phones one account may register; the least recently seen goes first. */
  PUSH_MAX_DEVICES_PER_USER: z.coerce.number().int().min(1).max(50).default(10),
  /**
   * Pushes notifications that go to everyone in a course (a course
   * published, a quiz assigned). Off, they still appear in-app.
   */
  NOTIFICATION_COURSE_WIDE_PUSH: booleanEnvironmentValueSchema.default(true),
  /**
   * Groups with more members than this push only mentions (and @everyone),
   * not every message: one message would otherwise wake thousands of
   * phones. Private chats always push.
   */
  // Live classes (live-classes/prd-v2/15).
  LIVE_NODES: liveNodesSchema,
  /** Live seats (camera/mic) per class unless the class sets its own. */
  LIVE_DEFAULT_SEAT_CAP: z.coerce.number().int().min(1).max(1000).default(100),
  /** Storage folder for the viewers' stream and instant replay (private). */
  LIVE_STREAM_FOLDER: z.string().default("protected/live"),
  /** Seconds of each stream piece; shorter is closer to live. */
  LIVE_STREAM_SEGMENT_SECONDS: z.coerce
    .number()
    .int()
    .min(1)
    .max(10)
    .default(2),
  /** LiveKit tokens: how long a token may be used to (re)connect. */
  LIVE_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86_400)
    .default(900),
  CHAT_PUSH_GROUP_MAX_MEMBERS: z.coerce.number().int().min(2).default(256),
  /**
   * "Reply" and "Mark as read" on a phone's chat notification: each chat
   * push to a phone carries a single-use token the app's native code uses
   * instead of the session. Off, pushes carry no token and the app shows
   * no buttons; a chat read elsewhere still clears the phone's notification.
   */
  PUSH_ACTIONS_ENABLED: booleanEnvironmentValueSchema.default(true),
  /** How long a push action token works: the chat push's own lifetime. */
  PUSH_ACTION_TOKEN_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(168)
    .default(48),

  // Web push (browsers, VAPID): chat messages with the tab closed
  /**
   * Kill switch for browser pushes. Off, browsers cannot subscribe and
   * none are sent; saved subscriptions are kept for when it is back on.
   * Needs PUSH_ENABLED too (the switch for every push).
   */
  WEB_PUSH_ENABLED: booleanEnvironmentValueSchema.default(true),
  /**
   * The VAPID key pair, base64url (65-byte public point, 32-byte private
   * scalar). `pnpm --filter @veolms/api web-push:keys` makes one. Unset:
   * web push is off. Changing it orphans every subscription: browsers
   * subscribe again on their next visit.
   */
  WEB_PUSH_VAPID_PUBLIC_KEY: z.string().trim().optional(),
  WEB_PUSH_VAPID_PRIVATE_KEY: z.string().trim().optional(),
  /**
   * Who the push services can contact about our pushes: a `mailto:` or
   * `https:` URL. Unset: WEB_URL.
   */
  WEB_PUSH_SUBJECT: z.string().trim().optional(),
  /**
   * Hosts a browser subscription may point at (a host or a `.suffix`),
   * comma-separated: the browsers' own push services. Anything else is
   * refused, so the API never posts to an address a visitor chose.
   */
  WEB_PUSH_ALLOWED_HOSTS: z
    .string()
    .default(
      "fcm.googleapis.com,.push.services.mozilla.com,.notify.windows.com,.push.apple.com",
    ),

  // Chat (course groups, team groups, private chats)
  /**
   * Kill switch for chat. Off, every /chat route answers 404 and the live
   * stream sends no chat events; nothing is deleted.
   */
  CHAT_ENABLED: booleanEnvironmentValueSchema.default(true),
  /** Open chat streams one user may hold on one API process (one per tab). */
  CHAT_STREAM_MAX_PER_USER: z.coerce.number().int().min(1).max(50).default(8),
  /**
   * Open chat streams one API process holds. Beyond it new streams get 503
   * with Retry-After, and the browser reconnects later (maybe elsewhere).
   */
  CHAT_STREAM_MAX_PER_PROCESS: z.coerce
    .number()
    .int()
    .min(10)
    .max(100_000)
    .default(4_000),
  /**
   * How often the chat retention job runs (course-group messages older than
   * the platform's retention, bodies of messages deleted over 7 days ago).
   * 0 turns it off.
   */
  CHAT_RETENTION_INTERVAL_HOURS: z.coerce
    .number()
    .min(0)
    .max(24 * 7)
    .default(6),
  /** The daily 10:00 (India) reminder of open chat tasks. */
  CHAT_TASK_REMINDERS: booleanEnvironmentValueSchema.default(true),

  // AI features (Platform → AI). The key an admin stores there wins; this
  // one is used when none is stored, so a server can be set up without
  // putting the key in the database.
  ANTHROPIC_API_KEY: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(20).optional(),
  ),
  /** The Anthropic workspace an organisation-level key must name. */
  ANTHROPIC_WORKSPACE_ID: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().max(100).optional(),
  ),
  /** Other AI providers' keys, used the same way (a stored key wins). */
  OPENAI_API_KEY: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(20).optional(),
  ),
  GEMINI_API_KEY: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(20).optional(),
  ),
  XAI_API_KEY: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(20).optional(),
  ),
  /** DeepSeek's key: it writes the Veo Agent's texts. */
  DEEPSEEK_API_KEY: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(20).optional(),
  ),
  /** TypeSafe's key for Jev, which scores written quiz answers. */
  TYPESAFE_API_KEY: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(20).optional(),
  ),
  /**
   * Sarvam AI's key for "Speak to text" in chat (staff speak, get English,
   * Hindi or Hinglish text to send). Without it the feature is hidden.
   */
  SARVAM_API_KEY: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(20).optional(),
  ),
  /**
   * Soniox's key, for turning voice messages sent to the Veo Agent into
   * text. Without it the agent asks for a few words instead, as for a photo.
   */
  SONIOX_API_KEY: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(20).optional(),
  ),
  /**
   * Where Soniox is asked. A key only works on the address of its own region
   * (the EU, Japan and India have their own).
   */
  SONIOX_API_URL: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.url().default("https://api.soniox.com"),
  ),

  // Chat assistants ("Claude" in chat; PRD "Claude Assistant in VeoLMS Chat")
  /**
   * Turns the chat assistant on. Off, every /assistant route answers 404,
   * nobody sees the assistant in Chats, and its chats are read-only.
   */
  ASSISTANT_ENABLED: booleanEnvironmentValueSchema.default(false),
  /**
   * SHA-256 (hex) of the agent service's token, sent as
   * `Authorization: Assistant <token>`. Unset, the agent routes refuse
   * every call. Make one with `openssl rand -hex 32`, hash it with
   * `printf %s TOKEN | sha256sum`, and keep the token itself only on the
   * agent's server.
   */
  ASSISTANT_AGENT_TOKEN_SHA256: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/u, "Expected a 64-character hex SHA-256")
    .transform((value) => value.toLowerCase())
    .optional(),
  /** Platform roles that may talk to the assistant, comma separated. */
  ASSISTANT_ALLOWED_ROLES: z
    .string()
    .default("admin,instructor")
    .transform((value) =>
      value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  /**
   * The Claude models people may choose in the assistant chat, comma
   * separated (opus, sonnet, haiku). Opus is the default when offered.
   */
  ASSISTANT_MODELS: z
    .string()
    .default("opus,sonnet,haiku")
    .transform((value) =>
      value
        .split(",")
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean),
    ),
  /**
   * Optional exact list of user ids allowed on top of the roles (comma
   * separated). Set during a test phase to limit the assistant to named
   * people; unset, everyone holding an allowed role may use it.
   */
  ASSISTANT_ALLOWED_USER_IDS: z
    .string()
    .optional()
    .transform((value) =>
      (value ?? "")
        .split(",")
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean),
    ),

  /**
   * Lets staff connect their own AI app (Claude, Codex, Gemini) at `/mcp`.
   * Off, `/mcp` and its sign-in addresses answer 404. An admin also turns
   * on "Allow connected AI apps" (Platform, Security).
   */
  MCP_ENABLED: booleanEnvironmentValueSchema.default(false),

  // The Veo Agent (tasks and support tickets in plain words, in chat)
  /**
   * Turns the Veo Agent on. Off, its routes answer 404, nobody sees it
   * in Chats, and no message is read. It decides with Jev (the TypeSafe
   * key and on/off in Platform → AI).
   */
  VEO_AGENT_ENABLED: booleanEnvironmentValueSchema.default(false),
  /** Messages the agent reads for one person per hour / per day. */
  VEO_AGENT_TURNS_PER_HOUR: z.coerce
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(30),
  VEO_AGENT_TURNS_PER_DAY: z.coerce
    .number()
    .int()
    .min(1)
    .max(10000)
    .default(200),

  // SMS Delivery
  /**
   * Country calling codes one-time codes may be sent to, comma separated
   * (for example "+91" or "+91,+1"). Unset allows every country. SMS is paid
   * per message and some destinations are premium-rate, so set this to the
   * countries the academy actually serves.
   */
  SMS_ALLOWED_COUNTRY_CODES: countryCallingCodesSchema,
  SMS_PROVIDER: z
    .enum(["auto", "msg91", "vonage", "twilio", "console"])
    .default("auto"),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_TEMPLATE_ID: z.string().optional(),
  MSG91_API_URL: z.string().default("https://control.msg91.com/api/v5/flow"),
  SMS_PRIMARY_URL: z.string().default("https://api.nexmo.com/v1/messages"),
  SMS_PRIMARY_KEY: z.string().optional(),
  SMS_PRIMARY_SECRET: z.string().optional(),
  SMS_BACKUP_URL: z.string().optional(),
  SMS_BACKUP_SID: z.string().optional(),
  SMS_BACKUP_TOKEN: z.string().optional(),
  SMS_BACKUP_FROM: z.string().default("+1234567890"),

  // WhatsApp (Meta Cloud API)
  /**
   * Sends phone verification codes on WhatsApp to numbers outside India,
   * and to Indian numbers when SMS fails. Off: every code goes by SMS, as
   * before. Without a number ID and token, WhatsApp runs in console mode
   * (the message is logged, nothing is sent).
   */
  WHATSAPP_OTP_ENABLED: booleanEnvironmentValueSchema.default(false),
  /**
   * With WhatsApp on, also send Indian (+91) numbers their code on WhatsApp
   * instead of SMS: every country gets WhatsApp. The SMS route (MSG91) stays
   * in place for when this is switched off again.
   */
  WHATSAPP_OTP_FOR_ALL_COUNTRIES: booleanEnvironmentValueSchema.default(false),
  /** Pinned Graph API version; Meta retires each about two years after release. */
  WHATSAPP_GRAPH_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/u, 'Expected a version such as "v24.0".')
    .default("v24.0"),
  WHATSAPP_GRAPH_BASE_URL: z.url().default("https://graph.facebook.com"),
  /** The sending number's ID in Meta (WhatsApp Manager > Phone numbers). */
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  /** The messaging account (WABA) ID, for template management. */
  WHATSAPP_BUSINESS_ACCOUNT_ID: z.string().optional(),
  /** System-user token (secret). */
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  /** The Meta app's secret, to check webhook signatures (secret). */
  WHATSAPP_APP_SECRET: z.string().optional(),
  /** A random string we choose and also enter in the Meta app's webhook setup. */
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  /** The approved authentication template for verification codes. */
  WHATSAPP_OTP_TEMPLATE_NAME: z.string().default("procodrr_verification_code"),
  WHATSAPP_OTP_TEMPLATE_LANGUAGE: z.string().default("en"),
  /** The Meta app's ID, to upload template examples; read from Meta if unset. */
  WHATSAPP_APP_ID: z.string().optional(),
  /** WhatsApp offers. Off: campaigns are never sent, scheduled or tested. */
  WHATSAPP_MARKETING_ENABLED: booleanEnvironmentValueSchema.default(false),
  /** Offers sent in one pass of the worker, about once a minute. */
  WHATSAPP_MARKETING_PER_CYCLE: z.coerce
    .number()
    .int()
    .min(1)
    .max(5_000)
    .default(300),
  /** How much of Meta's daily limit campaigns leave for sign-in codes. */
  WHATSAPP_CODES_RESERVE: z.coerce.number().int().min(0).default(500),
  /** Countries never sent a WhatsApp code (paid per message). Unset: none. */
  WHATSAPP_BLOCKED_COUNTRY_CODES: countryCallingCodesSchema,

  // Storage Configs
  STORAGE_ENDPOINT: z.string().optional(),
  // Public URL prefix. It may be a full Worker/custom-domain URL or the
  // same-origin route mounted by the web server, for example /cdn.
  CDN_URL: cdnUrlSchema.default("/cdn"),
  CDN_SIGNING_SECRET: z
    .string()
    .min(32, "CDN_SIGNING_SECRET must be at least 32 characters")
    .default("default_cdn_signing_secret_at_least_32_chars_long"),
  CDN_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86_400)
    .default(900),
  // A segment token cannot be revoked (it is an expiry signed with the
  // folder), so it is kept short: after a sign-out, or losing the course,
  // the rest of a paid video stops loading within this. The player renews
  // it while it plays, which needs a session that may still watch.
  CDN_HLS_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86_400)
    .default(300),
  CDN_PUBLIC_FOLDERS: folderListSchema(
    "public,thumbnails,course-hls,course-videos",
  ),
  CDN_PRIVATE_FOLDERS: folderListSchema("protected,media,transcoded"),
  STORAGE_REGION: z.string().default("us-east-1"),
  STORAGE_ACCESS_KEY_ID: z.string().optional(),
  STORAGE_SECRET_ACCESS_KEY: z.string().optional(),
  STORAGE_BUCKET: z.string().min(1).default("veolms"),
  /** Optional secondary bucket for keys matching `CDN_V2_PREFIXES`. */
  STORAGE_BUCKET_V2: optionalNonEmptyStringSchema,
  /** Comma-separated key prefixes served from `STORAGE_BUCKET_V2`. */
  CDN_V2_PREFIXES: keyPrefixListSchema,
  STORAGE_FORCE_PATH_STYLE: booleanEnvironmentValueSchema.default(false),

  // Fleet Manager & Video Processing Dispatch
  // 1. "mediaconvert" (inbuilt): Direct AWS MediaConvert SDK client
  // 2. "direct": Processed directly on API server (stubbed for future extension)
  // 3. "distributed": External worker VM / Lambda / Fleet Manager trigger
  VIDEO_DISPATCH_STRATEGY: z
    .enum([
      "mediaconvert",
      "inbuilt",
      "direct",
      "api-server",
      "distributed",
      "worker-vm",
      "lambda",
      "fleet",
      "usa",
    ])
    .default("mediaconvert"),

  /**
   * "Import from YouTube" in the lesson editor. Off by default: the API
   * then downloads with yt-dlp, runs ffmpeg (and, with the cloud DRM
   * plugin, Shaka Packager) on this host, so an operator turns it on where
   * there is disk and CPU for it.
   */
  YOUTUBE_IMPORT_ENABLED: booleanEnvironmentValueSchema.default(false),
  /** Imports one API instance works on at once. */
  YOUTUBE_IMPORT_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  /** Disk-backed scratch folder; defaults to the CLI's (VEOLMS_IMPORT_TMP, /var/lib/veolms/import, …). */
  YOUTUBE_IMPORT_SCRATCH_DIR: z.string().optional(),
  /** The most scratch space all imports on one instance may hold, in GiB. */
  YOUTUBE_IMPORT_MAX_SCRATCH_GB: z.coerce.number().min(1).max(500).default(20),
  /** An import does not start when less than this is free on the scratch disk, in GiB. */
  YOUTUBE_IMPORT_MIN_FREE_DISK_GB: z.coerce.number().min(0).max(500).default(8),
  /** Heights to keep from YouTube's ladder, highest first. */
  YOUTUBE_IMPORT_QUALITIES: z
    .string()
    .default("1080,720,480,360")
    .transform((value) =>
      value
        .split(",")
        .map((item) => item.trim().replace(/p$/i, ""))
        .filter((item) => /^\d{3,4}$/.test(item)),
    ),
  /** A yt-dlp binary to use instead of the managed ~/.veolms/bin copy. */
  YTDLP_PATH: z.string().optional(),
  /**
   * Netscape-format cookies for yt-dlp, for hosts YouTube asks to "confirm
   * you're not a bot". Keep it outside the repository, readable only by the
   * API's user.
   */
  YTDLP_COOKIES_FILE: z.string().optional(),
  /** An ffmpeg binary; otherwise ~/.veolms/bin, PATH, or a downloaded static build. */
  FFMPEG_PATH: z.string().optional(),

  // AWS MediaConvert Configuration
  MEDIACONVERT_ENDPOINT: z.string().optional(),
  MEDIACONVERT_REGION: z.string().optional(),
  MEDIACONVERT_ROLE_ARN: z.string().optional(),
  MEDIACONVERT_QUEUE_ARN: z.string().optional(),
  MEDIACONVERT_ACCESS_KEY_ID: z.string().optional(),
  MEDIACONVERT_SECRET_ACCESS_KEY: z.string().optional(),
  MEDIACONVERT_WEBHOOK_URL: z.string().url().optional(),
  MEDIACONVERT_WEBHOOK_SECRET: z.string().optional(),

  /**
   * Veo Media's API (https://media.example.com, without /v1). With the key
   * set too, lesson videos upload straight to Veo Media, are encoded there
   * and play from its delivery server; nothing goes through MEDIACONVERT_*.
   */
  VEO_MEDIA_API_URL: z.url().optional(),
  VEO_MEDIA_API_KEY: z.string().min(1).optional(),
  /** The Veo Media project's webhook secret; required with the two above. */
  VEO_MEDIA_WEBHOOK_SECRET: z.string().min(1).optional(),
  /**
   * The Veo Media project's playback key id and secret, and its delivery
   * server (https://delivery.example.com). With all three set, playback
   * links are signed here, with no call to Veo Media on each play.
   */
  VEO_MEDIA_PLAYBACK_KEY_ID: z.string().min(1).optional(),
  VEO_MEDIA_PLAYBACK_KEY_SECRET: z.string().min(1).optional(),
  VEO_MEDIA_DELIVERY_URL: z.url().optional(),

  /**
   * AWS MediaConvert job template name.
   * When set, the dispatcher uses this pre-created template instead of building
   * inline output settings. The template must exist in the same AWS account and
   * region, e.g. "DASH_ADAPTIVE_LADDER".
   */
  MEDIACONVERT_JOB_TEMPLATE: z.string().optional(),
  /** Optional comma-separated quality labels sent as template job metadata. */
  MEDIACONVERT_VIDEO_QUALITIES: z
    .string()
    .regex(/^\s*(?:all|\d{3,4}p\s*(,\s*\d{3,4}p\s*)*)$/i)
    .transform((value) =>
      value
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .join(","),
    )
    .optional(),
  /** Optional storyboard preference sent as template job metadata. */
  MEDIACONVERT_GENERATE_STORYBOARD: booleanEnvironmentValueSchema.optional(),
  /**
   * ClearKey DRM master key (hex). When set alongside DRM_MASTER_KEY_VERSION
   * the dispatcher injects drmKeySystem / drmMasterKeyVersion into the job's
   * UserMetadata so the webhook handler and license server can resolve the key.
   * The raw key is kept server-side only; it is never sent to AWS.
   */
  DRM_MASTER_KEY: z.string().optional(),
  /**
   * Monotonic version tag for DRM_MASTER_KEY. Embedded in UserMetadata so the
   * ClearKey license driver can look up the correct key version.
   */
  DRM_MASTER_KEY_VERSION: z.string().optional(),

  FLEET_MANAGER_TRIGGER_URL: z.string().url().optional(),
  FLEET_MANAGER_LAMBDA_NAME: z.string().optional(),
  PROBE_LAMBDA_NAME: z.string().optional(),
  FLEET_MANAGER_LAMBDA_REGION: z.string().optional(),
  FLEET_MANAGER_HEARTBEAT_SECONDS: z.coerce.number().int().min(1).default(10),
  FLEET_MANAGER_ACCESS_KEY_ID: z.string().optional(),
  FLEET_MANAGER_SECRET_ACCESS_KEY: z.string().optional(),

  /**
   * Who re-runs a learner's lab code before a pass is trusted: `trust` (the
   * learner's computer), `in-process` (this API), `lambda`. Unset: `trust`
   * in production, `in-process` elsewhere.
   */
  CODE_CHECK_RUNNER: z.enum(["trust", "in-process", "lambda"]).optional(),
  /** Required when CODE_CHECK_RUNNER=lambda. */
  CODE_CHECK_LAMBDA_NAME: z.string().optional(),
  /** Falls back to FLEET_MANAGER_LAMBDA_REGION, then STORAGE_REGION. */
  CODE_CHECK_LAMBDA_REGION: z.string().optional(),
  /** JSON `{"<kid>":"<base64url pkcs8 private key>"}`: keys that open sealed attempts. */
  CODE_ATTEMPT_SEALING_KEYS: z.string().optional(),
  /** Which kid in CODE_ATTEMPT_SEALING_KEYS the extension seals to now. */
  CODE_ATTEMPT_SEALING_KID: z.string().optional(),

  // Razorpay Gateway
  /**
   * Whether production refuses to start without the Razorpay keys. Our own
   * servers keep the default (true) so a lost key fails loudly. A
   * self-hosted academy that does not sell yet sets it to false: the API
   * starts, and a paid checkout answers "not configured" until keys are added.
   */
  PAYMENTS_REQUIRED: booleanEnvironmentValueSchema.default(true),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),

  // Dodo Payments, a merchant of record that takes cards from abroad. Off
  // while its API key is unset. The webhook key is the endpoint's secret
  // (whsec_…) from the Dodo dashboard. Test and live mode have separate
  // keys; the mode must match the key.
  DODO_PAYMENTS_API_KEY: z.string().optional(),
  DODO_PAYMENTS_WEBHOOK_KEY: z.string().optional(),
  DODO_PAYMENTS_ENVIRONMENT: z
    .enum(["test_mode", "live_mode"])
    .default("test_mode"),
  // Dodo, as the seller, charges the buyer's tax (GST, VAT, sales tax).
  // false: added on top of the course price at checkout, paid by the buyer.
  // true: taken out of the course price, so less of it reaches us.
  DODO_PAYMENTS_TAX_INCLUSIVE: booleanEnvironmentValueSchema.default(false),

  // Cashfree Payments, an Indian gateway that also takes cards and PayPal
  // from abroad (once Cashfree turns international payments on). Off while
  // its keys are unset. Its webhooks are signed with the secret key, so it
  // has no webhook secret of its own. Sandbox and production have separate
  // keys; the environment must match them.
  CASHFREE_APP_ID: z.string().optional(),
  CASHFREE_SECRET_KEY: z.string().optional(),
  CASHFREE_ENVIRONMENT: z.enum(["sandbox", "production"]).default("sandbox"),

  // Which gateway a new checkout opens. PAYMENT_GATEWAY_BY_COUNTRY lists
  // country:gateway pairs, ISO country codes, "*" for every other country:
  // by default buyers in India pay through Razorpay and everyone else
  // through Dodo Payments. A pair naming a gateway that is not set up is
  // skipped. A buyer whose country is not known gets PAYMENT_GATEWAY_DEFAULT.
  PAYMENT_GATEWAY_DEFAULT: z.string().trim().min(1).default("razorpay"),
  PAYMENT_GATEWAY_BY_COUNTRY:
    paymentGatewayByCountrySchema("IN:razorpay,*:dodo"),
  // The request header that carries the buyer's country, as Cloudflare
  // sends it in front of the API.
  PAYMENT_COUNTRY_HEADER: z
    .string()
    .trim()
    .toLowerCase()
    .default("cf-ipcountry"),
  // Development only: the country a checkout is taken to come from when
  // the request says none (there is no Cloudflare in front of a local API).
  // Set it to US to get the international gateway on localhost.
  PAYMENT_TEST_COUNTRY: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/u, "Expected a two-letter country code, such as US.")
    .transform((value) => value.toUpperCase())
    .optional(),
  // Automatic prices for buyers outside India use the day's USD/INR rate,
  // fetched from public sources (European Central Bank via Frankfurter, then
  // open.er-api.com). Set this to use a fixed rate instead: rupees per
  // dollar, such as 95.
  INTERNATIONAL_PRICE_INR_PER_USD: z.coerce.number().positive().optional(),
  // Countries whose buyers see and pay a course's rupee price, comma
  // separated ISO codes. Everywhere else, a course that has a price for
  // buyers outside India is shown and sold at that price. A buyer whose
  // country is not known gets the rupee price.
  DOMESTIC_PRICING_COUNTRIES: z
    .string()
    .trim()
    .default("IN")
    .transform((value) =>
      value
        .split(",")
        .map((code) => code.trim().toUpperCase())
        .filter((code) => /^[A-Z]{2}$/u.test(code)),
    ),

  // An extra payment taken by the gateway (a second payment for a paid
  // order, or a late payment for something the buyer already has) is sent
  // back to the buyer automatically. Set to false to only list such
  // payments for staff, who then refund them by hand.
  AUTO_REFUND_EXTRA_PAYMENTS: booleanEnvironmentValueSchema.default(true),
  // How many days a bank transfer a buyer reported keeps the gateway closed
  // for that purchase while staff have not answered it. After that the buyer
  // can pay another way; the request still waits for staff.
  MANUAL_PAYMENT_BLOCK_DAYS: z.coerce.number().int().min(1).max(365).default(7),
});

const webConfigSchema = z.object({
  WEB_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  VITE_API_BASE_URL: z.string().default("http://localhost:4000/v1"),
  VITE_COURSE_MEDIA_BASE_URL: cdnUrlSchema.optional(),
  VITE_CDN_URL: cdnUrlSchema.default("/cdn"),
  CDN_URL: cdnUrlSchema.default("/cdn"),
  STATIC_BUILD_API_URL: z.url().default("http://localhost:4000/v1"),
  OTP_RESEND_COOLDOWN_SECONDS: otpResendCooldownSecondsSchema,
});

const INSECURE_DEFAULTS: Record<string, string> = {
  SESSION_SECRET: "default_session_secret_at_least_32_chars_long",
  MFA_ENCRYPTION_KEY: "default_mfa_encryption_key_at_least_32_chars_long",
  SETUP_TOKEN: "veo_setup_token_123",
  CDN_SIGNING_SECRET: "default_cdn_signing_secret_at_least_32_chars_long",
};

type ParsedServerConfig = z.output<typeof serverConfigSchema>;

/** Config keys still holding the shipped placeholder secret. */
function findInsecureDefaults(parsed: ParsedServerConfig): string[] {
  return Object.entries(INSECURE_DEFAULTS)
    .filter(
      ([key, defaultValue]) =>
        parsed[key as keyof ParsedServerConfig] === defaultValue,
    )
    .map(([key]) => key);
}

/**
 * Config keys with no safe default that must be explicitly set once
 * deployed. Unlike INSECURE_DEFAULTS these have no fallback value at all
 * (`.optional()` in the schema) — left unset, callers have historically
 * papered over the gap with an ad-hoc placeholder instead of failing loudly.
 * Payment credentials belong here: a missing key must never silently
 * degrade into fake credentials that fail confusingly at the gateway.
 */
const REQUIRED_IN_PRODUCTION: Array<keyof ParsedServerConfig> = [
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
];

function findMissingRequiredInProduction(parsed: ParsedServerConfig): string[] {
  if (!parsed.PAYMENTS_REQUIRED) return [];
  return REQUIRED_IN_PRODUCTION.filter((key) => !parsed[key]);
}

/**
 * Falls back to `console` only when nothing is listening for mail anyway: a
 * non-production process still pointing at the default localhost SMTP host.
 * Any explicitly configured host means the operator wants real delivery, so a
 * development environment with real credentials (e.g. SES) still sends.
 */
/** Whether this is a live deployment (see DEPLOYMENT). */
function isProductionDeployment(parsed: ParsedServerConfig): boolean {
  return parsed.NODE_ENV === "production" || parsed.DEPLOYMENT === "production";
}

function resolveEmailTransport(parsed: ParsedServerConfig): "smtp" | "console" {
  if (parsed.EMAIL_TRANSPORT) {
    return parsed.EMAIL_TRANSPORT;
  }

  const usingDefaultHost = parsed.SMTP_HOST === "localhost";
  return parsed.NODE_ENV !== "production" && usingDefaultHost
    ? "console"
    : "smtp";
}

// Android apps sign passkeys with an origin of the form
// `android:apk-key-hash:<base64url SHA-256 of the signing cert>`. That is not
// a web URL: `new URL()` accepts it but reports its origin as the string
// "null", which would both lose the entry and allow opaque (sandboxed) pages.
const ANDROID_ORIGIN_PREFIX = "android:apk-key-hash:";

function isAndroidOrigin(origin: string): boolean {
  return origin.startsWith(ANDROID_ORIGIN_PREFIX);
}

// One comma-separated origins entry, normalised: http(s) URLs become their
// origin, Android key-hash origins are kept exactly as written (only when
// allowed), anything unparseable is kept as written, and "null" never passes.
function normalizeOriginEntry(
  entry: string,
  options: { allowAndroid: boolean },
): string | undefined {
  const trimmed = entry.trim();
  if (!trimmed) return undefined;
  if (isAndroidOrigin(trimmed)) {
    return options.allowAndroid ? trimmed : undefined;
  }
  let normalized = trimmed;
  try {
    const url = new URL(trimmed);
    if (url.protocol === "http:" || url.protocol === "https:") {
      normalized = url.origin;
    }
  } catch {
    // Not a URL: keep as written.
  }
  return normalized === "null" ? undefined : normalized;
}

function resolveWebAuthnOrigins(parsed: ParsedServerConfig): string[] {
  const origins = new Set<string>();

  try {
    origins.add(new URL(parsed.WEB_URL).origin);
  } catch {
    origins.add(parsed.WEB_URL);
  }

  if (parsed.WEBAUTHN_ORIGINS) {
    for (const origin of parsed.WEBAUTHN_ORIGINS.split(",")) {
      const normalized = normalizeOriginEntry(origin, { allowAndroid: true });
      if (normalized) origins.add(normalized);
    }
  }

  if (!isProductionDeployment(parsed)) {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
    origins.add("http://localhost:4173");
    origins.add("http://127.0.0.1:4173");
    origins.add("http://localhost:7000");
    origins.add("http://127.0.0.1:7000");
  }

  return Array.from(origins);
}

function resolveWebAuthnRpId(parsed: ParsedServerConfig): string {
  if (parsed.RP_ID && parsed.RP_ID.trim().length > 0) {
    return parsed.RP_ID.trim();
  }
  try {
    return new URL(parsed.WEB_URL).hostname;
  } catch {
    return "localhost";
  }
}

function resolveWebAuthnRpIds(
  resolvedRpId: string,
  origins: string[],
): string[] {
  const rpIds = new Set<string>();
  if (resolvedRpId) {
    rpIds.add(resolvedRpId);
  }
  for (const origin of origins) {
    // Android key-hash origins carry no host; the app's RP ID is the website's.
    if (isAndroidOrigin(origin)) continue;
    try {
      const hostname = new URL(origin).hostname;
      if (hostname) {
        rpIds.add(hostname);
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return Array.from(rpIds);
}

function resolveCorsOrigins(parsed: ParsedServerConfig): string[] {
  // Browsers never send an Android key-hash origin, so CORS takes only the
  // web origins of the WebAuthn list.
  const origins = new Set(
    resolveWebAuthnOrigins(parsed).filter((origin) => !isAndroidOrigin(origin)),
  );

  if (parsed.CORS_ORIGINS) {
    for (const origin of parsed.CORS_ORIGINS.split(",")) {
      const normalized = normalizeOriginEntry(origin, { allowAndroid: false });
      if (normalized) origins.add(normalized);
    }
  }

  return Array.from(origins);
}

export type ServerConfig = Omit<
  ParsedServerConfig,
  | "RP_ID"
  | "WEBAUTHN_ORIGINS"
  | "CORS_ORIGINS"
  | "ACADEMY_NAME"
  | "RP_NAME"
  | "CODE_CHECK_RUNNER"
> & {
  CODE_CHECK_RUNNER: "trust" | "in-process" | "lambda";
  ACADEMY_NAME: string;
  EMAIL_TRANSPORT: "smtp" | "console";
  /** A live deployment: NODE_ENV=production, or DEPLOYMENT=production. */
  PRODUCTION_DEPLOYMENT: boolean;
  /** DEPLOYMENT=test: runs as production does, for testers only. */
  TEST_SITE: boolean;
  RP_ID: string;
  WEBAUTHN_ORIGINS: string[];
  WEBAUTHN_RP_IDS: string[];
  CORS_ORIGINS: string[];
};

/** The trust warning is for the log once, not for every config load. */
let trustWarned = false;

export function loadServerConfig(
  environment: Record<string, string | undefined>,
): ServerConfig {
  const parsed = serverConfigSchema.parse(environment);
  // The development-only switches are honoured when NODE_ENV is
  // `development`, which is also the schema's default: a deployment that
  // forgot NODE_ENV would have them on. So they need it named outright.
  const developmentOnly = [
    parsed.LOCAL_FIXED_OTP ? "LOCAL_FIXED_OTP" : null,
    parsed.LOCAL_ANY_COURSE_UNENROLL ? "LOCAL_ANY_COURSE_UNENROLL" : null,
    parsed.TEST_LOGIN_STAFF_ALLOWED ? "TEST_LOGIN_STAFF_ALLOWED" : null,
  ].filter((name): name is string => name !== null);
  if (developmentOnly.length > 0 && !environment.NODE_ENV?.trim()) {
    throw new Error(
      `Refusing to start with ${developmentOnly.join(", ")} set and no NODE_ENV: ` +
        "set NODE_ENV=development explicitly for these development-only switches.",
    );
  }
  const offenders = findInsecureDefaults(parsed);
  const missingRequired = findMissingRequiredInProduction(parsed);

  const liveDeployment = isProductionDeployment(parsed);
  // A test site keeps two sign-in conveniences production refuses.
  const testSite = parsed.DEPLOYMENT === "test";
  if (liveDeployment) {
    if (parsed.LOCAL_FIXED_OTP) {
      throw new Error(
        "Refusing to start in production with LOCAL_FIXED_OTP set: it lets anyone sign in to any account. " +
          "Remove it from the environment.",
      );
    }
    if (parsed.TEST_LOGIN_STAFF_ALLOWED && !testSite) {
      throw new Error(
        "Refusing to start in production with TEST_LOGIN_STAFF_ALLOWED set: it lets a shared test code open a staff account. " +
          "Remove it from the environment.",
      );
    }
    if (parsed.LOCAL_ANY_COURSE_UNENROLL) {
      throw new Error(
        "Refusing to start in production with LOCAL_ANY_COURSE_UNENROLL set: it lets any student give up a paid course. " +
          "Remove it from the environment.",
      );
    }
    if (parsed.OAUTH_ALLOW_MOCK_CODES) {
      throw new Error(
        "Refusing to start in production with OAUTH_ALLOW_MOCK_CODES set: it accepts made-up Google sign-in codes. " +
          "Remove it from the environment.",
      );
    }
    if (parsed.SKIP_ADMIN_MFA && !testSite) {
      throw new Error(
        "Refusing to start in production with SKIP_ADMIN_MFA set: staff accounts would need no second step. " +
          "Remove it from the environment.",
      );
    }
    if (
      testSite &&
      (parsed.TEST_LOGIN_STAFF_ALLOWED || parsed.SKIP_ADMIN_MFA)
    ) {
      console.warn(
        "[SECURITY WARNING] DEPLOYMENT=test: this is a test site. " +
          [
            parsed.TEST_LOGIN_STAFF_ALLOWED
              ? "A shared test code can open a staff account (TEST_LOGIN_STAFF_ALLOWED)."
              : null,
            parsed.SKIP_ADMIN_MFA
              ? "Staff need no second sign-in step (SKIP_ADMIN_MFA)."
              : null,
          ]
            .filter(Boolean)
            .join(" ") +
          " Never run a site with real accounts this way.",
      );
    }
    if (parsed.PAYMENT_TEST_COUNTRY) {
      throw new Error(
        "Refusing to start in production with PAYMENT_TEST_COUNTRY set: every buyer would be priced as that country. " +
          "Remove it from the environment.",
      );
    }
    if (parsed.MCP_ENABLED && !parsed.API_PUBLIC_URL) {
      throw new Error(
        "Refusing to start in production with MCP_ENABLED and no API_PUBLIC_URL: " +
          "AI apps would be sent to an address on this computer to sign in.",
      );
    }
    if (offenders.length > 0) {
      throw new Error(
        `Refusing to start in production with default value(s) for: ${offenders.join(", ")}. ` +
          `Set real secrets via environment variables.`,
      );
    }
    // Operational, not a protection: kept for NODE_ENV=production only, so
    // setting DEPLOYMENT on a running system cannot stop it over a gateway
    // it never configured.
    if (parsed.NODE_ENV === "production" && missingRequired.length > 0) {
      throw new Error(
        `Refusing to start in production without required value(s) for: ${missingRequired.join(", ")}. ` +
          `Set these via environment variables — a payment gateway must never boot with missing credentials.`,
      );
    }
    if (parsed.TRUST_PROXY === true) {
      // Not refused: a deployment may rely on it. With "true", the client
      // address is whatever the X-Forwarded-For header claims, and every
      // per-address limit (sign-in codes, sign-in attempts) keys on it.
      console.warn(
        "[SECURITY WARNING] TRUST_PROXY=true trusts any X-Forwarded-For value a client sends. " +
          "Set it to the number of proxies in front of the API, or to their addresses, so per-address limits cannot be sidestepped.",
      );
    }
  } else if (offenders.length > 0) {
    // Warn in development so misconfigured environments are caught early
    console.warn(
      `\x1b[33m[SECURITY WARNING]\x1b[0m Running with insecure default value(s) for: ${offenders.join(", ")}. ` +
        `Set proper secrets via environment variables before deploying.`,
    );
  }

  // Any deployed site (test sites too) trusts the learner's computer by default:
  // in-process learner code can read this API's environment on Linux.
  const deployed = liveDeployment || testSite;
  const codeCheckRunner =
    parsed.CODE_CHECK_RUNNER ?? (deployed ? "trust" : "in-process");
  if (codeCheckRunner === "lambda" && !parsed.CODE_CHECK_LAMBDA_NAME) {
    throw new Error("CODE_CHECK_RUNNER=lambda needs CODE_CHECK_LAMBDA_NAME.");
  }
  if (
    parsed.VEO_MEDIA_API_URL &&
    parsed.VEO_MEDIA_API_KEY &&
    !parsed.VEO_MEDIA_WEBHOOK_SECRET
  ) {
    throw new Error(
      "VEO_MEDIA_API_URL and VEO_MEDIA_API_KEY need VEO_MEDIA_WEBHOOK_SECRET (the Veo Media project's webhook secret): without it no video would ever become ready.",
    );
  }
  if (deployed && codeCheckRunner === "trust" && !trustWarned) {
    trustWarned = true;
    console.warn(
      "Lab passes are trusted from the learner's computer until CODE_CHECK_RUNNER=lambda.",
    );
  }

  const resolvedRpId = resolveWebAuthnRpId(parsed);
  const origins = resolveWebAuthnOrigins(parsed);
  const rpIds = resolveWebAuthnRpIds(resolvedRpId, origins);
  const corsOrigins = resolveCorsOrigins(parsed);

  const { RP_NAME: legacyAcademyName, ...current } = parsed;
  return {
    ...current,
    CODE_CHECK_RUNNER: codeCheckRunner,
    ACADEMY_NAME: parsed.ACADEMY_NAME || legacyAcademyName || "VeoLMS",
    EMAIL_TRANSPORT: resolveEmailTransport(parsed),
    PRODUCTION_DEPLOYMENT: liveDeployment,
    TEST_SITE: testSite,
    RP_ID: resolvedRpId,
    WEBAUTHN_ORIGINS: origins,
    WEBAUTHN_RP_IDS: rpIds,
    CORS_ORIGINS: corsOrigins,
  };
}

export function loadWebConfig(environment: Record<string, string | undefined>) {
  return webConfigSchema.parse({
    ...environment,
    // VITE_CDN_URL is the browser-facing setting. Fall back to CDN_URL so
    // existing local/server environments continue to configure the web app.
    VITE_CDN_URL: environment.VITE_CDN_URL || environment.CDN_URL,
  });
}
export * from "./site.ts";
export * from "./usage-limits.ts";
