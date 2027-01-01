/**
 * The real VeoLMS API, started against the flow test database, with the
 * outside world replaced: email is captured instead of sent (so a test can
 * read the sign-in code the learner would have received), and payments go
 * to a fake gateway. Everything else (routes, access rules, sessions,
 * caches, the database) is what production runs.
 */
import "./flow-env.ts";

import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { sql } from "kysely";
import type {
  AppServices,
  EmailContent,
  EmailService,
  WhatsAppClient,
  WhatsAppSendResult,
  WhatsAppTemplate,
} from "@veolms/services";

import { FakeObjectStorage } from "./fake-object-storage.ts";
import {
  FakePaymentGateway,
  fakePaymentGateways,
} from "./fake-payment-gateway.ts";
import { FLOW_ADMIN } from "./flow-fixtures.ts";
import type { TestClock } from "./test-clock.ts";
import type { Clock } from "../../../src/lib/clock.ts";

const { systemClock } = await import("../../../src/lib/clock.ts");
const { createDatabase } = await import("@veolms/database");
const { createServices } = await import("@veolms/services");
const { config } = await import("../../../src/config.ts");
const { createApp } = await import("../../../src/app.ts");

export interface SentEmail {
  to: string;
  subject: string;
  text: string;
  /** Files sent with it (an invoice, a certificate). */
  attachments: { filename: string; contentType: string; content: Buffer }[];
  /** A calendar invitation sent with it (a workshop or meeting). */
  calendar?: unknown;
}

/** Keeps every email the API sends; nothing leaves the machine. */
class CapturingEmailService implements EmailService {
  readonly sent: SentEmail[] = [];

  async send(
    to: string,
    content: EmailContent,
    options?: {
      attachments?: readonly SentEmail["attachments"][number][];
      calendar?: unknown;
    },
  ) {
    this.sent.push({
      to: to.toLowerCase(),
      subject: content.subject,
      text: `${content.text ?? ""}\n${content.html ?? ""}`,
      attachments: [...(options?.attachments ?? [])],
      ...(options?.calendar ? { calendar: options.calendar } : {}),
    });
    return { status: "logged" as const };
  }

  async verify() {
    return true;
  }

  async close() {}

  /** The six-digit code in the last email sent to `to`. */
  lastCodeFor(to: string): string {
    const email = this.sent.findLast((mail) => mail.to === to.toLowerCase());
    const code = email?.text.match(/\b(\d{6})\b/u)?.[1];
    if (!code) throw new Error(`No code was emailed to ${to}`);
    return code;
  }
}

/** Keeps every text message the API sends; nothing leaves the machine. */
class CapturingSms {
  readonly sent: { to: string; text: string }[] = [];
  /** Numbers whose texts fail, as a provider outage would. */
  readonly failingNumbers = new Set<string>();

  /** The six-digit code in the last text sent to `to`. */
  lastCodeFor(to: string): string {
    const sms = this.sent.findLast((message) => message.to === to);
    const code = sms?.text.match(/\b(\d{6})\b/u)?.[1];
    if (!code) throw new Error(`No code was texted to ${to}`);
    return code;
  }
}

/**
 * Keeps every WhatsApp template the API sends; nothing leaves the machine.
 * Each gets a message ID, as Meta gives one, so a test can send the
 * webhook delivery that reports on it.
 */
class CapturingWhatsApp implements WhatsAppClient {
  readonly mode = "cloud" as const;
  readonly sent: {
    to: string;
    template: WhatsAppTemplate;
    messageId: string;
  }[] = [];
  /** Numbers Meta refuses at once as having no WhatsApp. */
  readonly notOnWhatsApp = new Set<string>();
  #counter = 0;

  async sendTemplate(
    to: string,
    template: WhatsAppTemplate,
  ): Promise<WhatsAppSendResult> {
    if (this.notOnWhatsApp.has(to)) {
      return {
        status: "failed",
        code: "NOT_ON_WHATSAPP",
        message: "Message undeliverable",
        metaCode: 131026,
      };
    }
    this.#counter += 1;
    const messageId = `wamid.flow.${process.pid}.${this.#counter}`;
    this.sent.push({ to, template, messageId });
    return { status: "sent", messageId };
  }

  async sendText(): Promise<WhatsAppSendResult> {
    return { status: "logged" };
  }

  async markRead() {
    return true;
  }

  /** The code in the last template sent to `to`, and its message ID. */
  lastFor(to: string): { code: string; messageId: string } {
    const message = this.sent.findLast((entry) => entry.to === to);
    const code = message?.template.components?.[0]?.parameters[0]?.text;
    if (!message || !code) throw new Error(`No WhatsApp code went to ${to}`);
    return { code, messageId: message.messageId };
  }
}

const silentLogger = {
  level: "silent",
  fatal() {},
  error() {},
  warn() {},
  info() {},
  debug() {},
  trace() {},
  silent() {},
  child() {
    return silentLogger;
  },
} as unknown as FastifyBaseLogger;

export interface FlowApp {
  app: FastifyInstance;
  database: ReturnType<typeof createDatabase>;
  email: CapturingEmailService;
  sms: CapturingSms;
  whatsapp: CapturingWhatsApp;
  gateway: FakePaymentGateway;
  /** Where uploads go: a test sends a file to the link the API signed. */
  storage: FakeObjectStorage;
  /** The services the API runs with (email, storage, gateways replaced). */
  services: AppServices;
  /**
   * The learning clock the API reads. Move it to stand on another learning
   * day; sign-in and sessions keep the real time they run in.
   */
  clock: Clock;
  /** A new visitor with an address of their own (rate limits are per address). */
  visitor(): FlowClient;
  close(): Promise<void>;
}

let addressCounter = 0;

export interface FlowAppOptions {
  /** Print the API's errors (the browser tests' server does); silent by default. */
  logErrors?: boolean;
  /**
   * The learning clock. A file that moves learning days passes its own, so
   * it can reset it between tests. Defaults to the system clock, so ordinary
   * files see the same moving time production does.
   */
  clock?: TestClock;
}

export async function startFlowApp(
  options: FlowAppOptions = {},
): Promise<FlowApp> {
  const database = createDatabase(config.DATABASE_URL, {
    applicationName: "veolms-flow-tests",
  });
  // Rate limits are counted in the database, shared by every API process.
  // Each test file starts with none, as it did when each file's API counted
  // in its own memory: files reuse visitor addresses and the one admin.
  await sql`delete from rate_limit_counters`.execute(database);
  // Some limits are counted from the stored codes themselves (the per-IP
  // OTP window). Clearing them too means a file does not inherit the codes
  // earlier files sent from the same reused visitor addresses.
  await sql`delete from otp_codes`.execute(database);
  // AI is settings in the database too. Each file starts with it off, so
  // a file that turned it on (with fake keys) does not send the next
  // file's written quiz answers to an AI. A file that needs AI turns it on.
  // The keys and the models go too: the first key saved chooses the models.
  await sql`delete from ai_settings`.execute(database);
  await sql`delete from ai_provider_keys`.execute(database);
  // What Veo may do is switched on by the files that are about it.
  await sql`delete from veo_agent_features`.execute(database);
  // Nor does a provider that failed on purpose in one file stay paused.
  await sql`delete from ai_provider_health`.execute(database);
  const email = new CapturingEmailService();
  const gateway = new FakePaymentGateway();
  const storage = new FakeObjectStorage();
  const sms = new CapturingSms();
  const whatsapp = new CapturingWhatsApp();
  const created = createServices({ config, logger: silentLogger });
  const services = {
    ...created,
    email,
    sms: {
      ...created.sms,
      async send(to: string, content: { text: string }) {
        if (sms.failingNumbers.has(to)) {
          return { status: "failed" as const, error: new Error("SMS down") };
        }
        sms.sent.push({ to, text: content.text });
        return { status: "logged" as const };
      },
    },
    whatsapp,
    paymentGateways: fakePaymentGateways(gateway),
  };
  storage.install(services.storage);
  const clock = options.clock ?? systemClock;
  const app = await createApp({
    database,
    logger: options.logErrors ? { level: "error" } : false,
    services,
    clock,
  });
  await app.ready();

  return {
    app,
    database,
    email,
    sms,
    whatsapp,
    gateway,
    storage,
    services: services as AppServices,
    clock,
    visitor: () => {
      addressCounter += 1;
      // A documentation range (TEST-NET-2), one address per visitor.
      const address = `198.51.${Math.floor(addressCounter / 250)}.${(addressCounter % 250) + 1}`;
      return new FlowClient(app, email, address);
    },
    async close() {
      await app.close();
      await database.destroy();
    },
  };
}

export interface FlowResponse<T = unknown> {
  status: number;
  body: { data?: T; error?: { code?: string; message?: string } } & Record<
    string,
    unknown
  >;
  headers: Record<string, unknown>;
}

const SESSION_COOKIE = "veolms-session";

/**
 * One browser: it keeps the cookies the API sets, as a browser would, and
 * sends them back on every request.
 */
export class FlowClient {
  readonly cookies = new Map<string, string>();
  readonly #app: FastifyInstance;
  readonly #email: CapturingEmailService;
  readonly address: string;

  constructor(
    app: FastifyInstance,
    email: CapturingEmailService,
    address: string,
  ) {
    this.#app = app;
    this.#email = email;
    this.address = address;
  }

  get signedIn(): boolean {
    return this.cookies.has(SESSION_COOKIE);
  }

  async request<T = unknown>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ): Promise<FlowResponse<T>> {
    const cookie = [...this.cookies]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
    const response = await this.#app.inject({
      method,
      url,
      remoteAddress: this.address,
      headers: {
        "user-agent": "veolms-flow-tests",
        // A raw body (a webhook delivery) is sent exactly as given.
        ...(typeof payload === "string"
          ? { "content-type": "application/json" }
          : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(payload === undefined ? {} : { payload: payload as string | object }),
    });
    for (const set of response.cookies as {
      name: string;
      value: string;
      maxAge?: number;
      expires?: Date;
    }[]) {
      const cleared =
        set.value === "" ||
        set.maxAge === 0 ||
        (set.expires !== undefined && set.expires.getTime() <= Date.now());
      if (cleared) this.cookies.delete(set.name);
      else this.cookies.set(set.name, set.value);
    }
    let body: FlowResponse<T>["body"] = {};
    try {
      body = response.body ? JSON.parse(response.body) : {};
    } catch {
      body = { raw: response.body };
    }
    return { status: response.statusCode, body, headers: response.headers };
  }

  get<T = unknown>(url: string) {
    return this.request<T>("GET", url);
  }

  post<T = unknown>(url: string, payload: unknown = {}) {
    return this.request<T>("POST", url, payload);
  }

  patch<T = unknown>(url: string, payload: unknown = {}) {
    return this.request<T>("PATCH", url, payload);
  }

  put<T = unknown>(url: string, payload: unknown = {}) {
    return this.request<T>("PUT", url, payload);
  }

  delete<T = unknown>(url: string) {
    return this.request<T>("DELETE", url);
  }

  /**
   * Who the API takes this browser to be: the user's id, or null. `/auth/me`
   * answers 200 either way (with no user when there is no session), as the
   * web asks it on every page.
   */
  async whoAmI(): Promise<string | null> {
    const me = await this.get<{ id: string } | null>("/v1/auth/me");
    if (me.status !== 200) {
      throw new Error(`/auth/me answered ${me.status}`);
    }
    return me.body.data?.id ?? null;
  }

  /** Asks for a code and returns the one that was emailed. */
  async requestCode(emailAddress: string): Promise<string> {
    let sent = await this.post("/v1/auth/otp/send", { email: emailAddress });
    // Asked again within the resend wait (1 s in these tests): wait it out,
    // as the sign-in screen's countdown makes a learner do.
    for (let retry = 0; sent.status === 429 && retry < 3; retry += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      sent = await this.post("/v1/auth/otp/send", { email: emailAddress });
    }
    if (sent.status !== 200) {
      throw new Error(
        `Sending a code to ${emailAddress} answered ${sent.status}: ${JSON.stringify(sent.body)}`,
      );
    }
    return this.#email.lastCodeFor(emailAddress);
  }

  /** Signs a new learner up, as the sign-up screen does. */
  async signUp(
    learner: NewLearner,
  ): Promise<FlowResponse<{ user: { id: string } }>> {
    const code = await this.requestCode(learner.email);
    return this.post("/v1/auth/register", {
      email: learner.email,
      code,
      username: learner.username,
      displayName: learner.displayName,
    });
  }

  /** Signs an existing account in with an emailed code. */
  async signIn(emailAddress: string) {
    const code = await this.requestCode(emailAddress);
    return this.post<{ user: { id: string } }>("/v1/auth/login", {
      email: emailAddress,
      code,
    });
  }
}

export interface NewLearner {
  email: string;
  username: string;
  displayName: string;
}

let learnerCounter = 0;

/** A learner nobody has signed up yet. */
export function newLearner(label = "learner"): NewLearner {
  learnerCounter += 1;
  const id = `${process.pid}${learnerCounter}${Math.floor(Math.random() * 1e6)}`;
  return {
    email: `${label}.${id}@flow.test`,
    // At most 30 long. A long label is cut, never the part that makes it unique.
    username: `${label.slice(0, 29 - id.length)}_${id}`,
    displayName: `Flow ${label} ${learnerCounter}`,
  };
}

/** Signs up a learner in a browser of their own and returns that browser. */
export async function signedUpLearner(
  flow: FlowApp,
  label?: string,
): Promise<{ client: FlowClient; learner: NewLearner; userId: string }> {
  const learner = newLearner(label);
  const client = flow.visitor();
  const response = await client.signUp(learner);
  if (response.status !== 201) {
    throw new Error(
      `Sign-up answered ${response.status}: ${JSON.stringify(response.body)}`,
    );
  }
  return { client, learner, userId: response.body.data!.user.id };
}

/** The academy's administrator, signed in. */
export async function signedInAdmin(flow: FlowApp): Promise<FlowClient> {
  // A file may sign the one administrator in more than once; clear their
  // earlier codes so the resend wait and per-destination allowance do not
  // stand in the way.
  await flow.database
    .deleteFrom("otp_codes")
    .where("identifier", "=", FLOW_ADMIN.email.toLowerCase())
    .execute();
  const client = flow.visitor();
  // Every flow file signs the admin in once, from a fresh process but into
  // the same database, so the codes of the earlier files would count
  // against the admin's daily limit; they are spent, so they go.
  await flow.database
    .deleteFrom("otp_codes")
    .where("identifier", "=", FLOW_ADMIN.email)
    .execute();
  const response = await client.signIn(FLOW_ADMIN.email);
  if (response.status !== 200) {
    throw new Error(
      `Admin sign-in answered ${response.status}: ${JSON.stringify(response.body)}`,
    );
  }
  return client;
}
