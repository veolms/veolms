import type { FastifyBaseLogger } from "fastify";

/**
 * A thin client for Meta's WhatsApp Cloud API (Graph API). It takes its
 * settings as an object, not from global config: today one academy sends
 * from one number, and an academy with its own number later only changes
 * where these settings come from.
 */
export interface WhatsAppSettings {
  /** The sending number's ID in Meta (not the phone number itself). */
  phoneNumberId?: string | undefined;
  /** A system-user token with whatsapp_business_messaging. */
  accessToken?: string | undefined;
  /** Pinned Graph API version, for example "v24.0". */
  graphVersion: string;
  /** Only tests point this elsewhere. */
  graphBaseUrl?: string | undefined;
}

/** Our own names for what went wrong, so callers never read Meta's numbers. */
export type WhatsAppErrorCode =
  /** The number has no WhatsApp account (or one too old to receive). */
  | "NOT_ON_WHATSAPP"
  /** The number is malformed or not a phone number. */
  | "INVALID_NUMBER"
  /** Too many messages: to this number, or from our number. */
  | "RATE_LIMITED"
  /** The template is paused, disabled, or does not exist (yet). */
  | "TEMPLATE_UNAVAILABLE"
  /** Meta will not send paid messages: no payment method, or it failed. */
  | "PAYMENT_ISSUE"
  /** The token is wrong, expired, or lacks permission. */
  | "AUTH_FAILED"
  /** Free-form text outside the 24-hour customer-service window. */
  | "WINDOW_CLOSED"
  /** Meta chose not to deliver (spam limits, policy, blocked account). */
  | "NOT_DELIVERED"
  /** Meta could not be reached, or answered something unexpected. */
  | "UNAVAILABLE";

export type WhatsAppSendResult =
  | { status: "sent"; messageId: string }
  /** Console mode: nothing left the machine. */
  | { status: "logged" }
  | {
      status: "failed";
      code: WhatsAppErrorCode;
      message: string;
      /** Meta's own error code, kept for the message log. */
      metaCode?: number | undefined;
    };

/** One value of a template's send; which fields it has follows `type`. */
export interface WhatsAppTemplateParameter {
  type:
    | "text"
    | "image"
    | "video"
    | "document"
    | "location"
    | "payload"
    | "coupon_code"
    | "limited_time_offer";
  text?: string | undefined;
  /** For a named variable. */
  parameter_name?: string | undefined;
  image?: { link: string } | undefined;
  video?: { link: string } | undefined;
  document?: { link: string; filename?: string | undefined } | undefined;
  location?:
    | { latitude: number; longitude: number; name: string; address: string }
    | undefined;
  payload?: string | undefined;
  coupon_code?: string | undefined;
  limited_time_offer?: { expiration_time_ms: number } | undefined;
}

export interface WhatsAppTemplateComponent {
  type: "header" | "body" | "button" | "limited_time_offer" | "carousel";
  sub_type?: "url" | "quick_reply" | "copy_code" | undefined;
  index?: string | undefined;
  /** Empty for the carousel, whose values are in its cards. */
  parameters: WhatsAppTemplateParameter[];
  cards?:
    | { card_index: number; components: WhatsAppTemplateComponent[] }[]
    | undefined;
}

export interface WhatsAppTemplate {
  name: string;
  language: string;
  components?: WhatsAppTemplateComponent[] | undefined;
}

export interface WhatsAppClient {
  /** "console" logs instead of sending: no number ID or token is set. */
  readonly mode: "cloud" | "console";
  /** Sends an approved template; the only kind allowed to open a chat. */
  sendTemplate(
    to: string,
    template: WhatsAppTemplate,
    options?: {
      /** Comes back with every status Meta reports about this message. */
      reference?: string | undefined;
    },
  ): Promise<WhatsAppSendResult>;
  /** Free-form text; Meta accepts it only inside the 24-hour window. */
  sendText(
    to: string,
    body: string,
    options?: { reference?: string | undefined },
  ): Promise<WhatsAppSendResult>;
  /** Shows the learner's message as read (blue ticks). */
  markRead(messageId: string): Promise<boolean>;
}

export interface WhatsAppClientOptions {
  settings: WhatsAppSettings;
  logger: FastifyBaseLogger;
  /** Replaced in tests. */
  fetch?: typeof fetch;
}

const DEFAULT_GRAPH_BASE_URL = "https://graph.facebook.com";
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * The authentication template Meta defines: the code in the body and the
 * same code behind the copy-code button. Meta fixes the wording; we only
 * pass the code.
 */
export function authenticationTemplate(
  name: string,
  language: string,
  code: string,
): WhatsAppTemplate {
  return {
    name,
    language,
    components: [
      { type: "body", parameters: [{ type: "text", text: code }] },
      {
        type: "button",
        sub_type: "url",
        index: "0",
        parameters: [{ type: "text", text: code }],
      },
    ],
  };
}

/**
 * Meta's error code (from a send's answer or a webhook's failed status) in
 * our own words. Codes are listed in Meta's "Error codes" page for Cloud API.
 */
export function mapWhatsAppError(
  metaCode: number | undefined,
  httpStatus?: number,
): WhatsAppErrorCode {
  switch (metaCode) {
    case 131026: // Message undeliverable: not on WhatsApp, or an old app.
    case 133010: // Phone number not registered.
      return "NOT_ON_WHATSAPP";
    case 100: // Invalid parameter (often the number).
    case 131009: // Parameter value is not valid.
    case 131021: // Recipient cannot be the sender.
      return "INVALID_NUMBER";
    case 4:
    case 80007:
    case 130429: // Throughput reached.
    case 131048: // Spam rate limit hit.
    case 131056: // Too many messages to this number.
      return "RATE_LIMITED";
    case 132000: // Template parameter count mismatch.
    case 132001: // Template does not exist.
    case 132007: // Template format character policy violated.
    case 132012: // Template parameter format mismatch.
    case 132015: // Template is paused.
    case 132016: // Template is disabled.
      return "TEMPLATE_UNAVAILABLE";
    case 131042: // Business eligibility: payment issue.
      return "PAYMENT_ISSUE";
    case 0:
    case 3:
    case 10:
    case 190: // Access token expired or invalid.
    case 200:
      return "AUTH_FAILED";
    case 131047: // More than 24 hours since the learner last wrote.
      return "WINDOW_CLOSED";
    case 131031: // Account locked.
    case 131050: // The person turned marketing messages off.
    case 131049: // Meta chose not to deliver (marketing limits).
    case 368: // Temporarily blocked for policy reasons.
    case 130472: // Number is part of an experiment.
      return "NOT_DELIVERED";
    default:
      if (httpStatus === 401 || httpStatus === 403) return "AUTH_FAILED";
      if (httpStatus === 429) return "RATE_LIMITED";
      return "UNAVAILABLE";
  }
}

/** Meta wants the number as digits only, country code first, no "+". */
export function toWhatsAppNumber(phoneNo: string): string {
  return phoneNo.replace(/\D/gu, "");
}

/** Meta hands this back with every status of the message. */
const referenceOf = (options?: { reference?: string | undefined }) =>
  options?.reference ? { biz_opaque_callback_data: options.reference } : {};

interface GraphErrorBody {
  error?: {
    code?: number;
    message?: string;
    error_data?: { details?: string };
  };
  messages?: { id?: string }[];
  success?: boolean;
}

export function createWhatsAppClient({
  settings,
  logger,
  fetch: fetchImpl = fetch,
}: WhatsAppClientOptions): WhatsAppClient {
  const log = logger.child({ service: "whatsapp" });
  const configured = Boolean(settings.phoneNumberId && settings.accessToken);
  const baseUrl = (settings.graphBaseUrl ?? DEFAULT_GRAPH_BASE_URL).replace(
    /\/+$/u,
    "",
  );
  const messagesUrl = `${baseUrl}/${settings.graphVersion}/${settings.phoneNumberId ?? ""}/messages`;

  async function post(payload: object): Promise<{
    ok: boolean;
    status: number;
    body: GraphErrorBody;
  }> {
    const response = await fetchImpl(messagesUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${settings.accessToken ?? ""}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    let body: GraphErrorBody = {};
    try {
      body = (await response.json()) as GraphErrorBody;
    } catch {
      body = {};
    }
    return { ok: response.ok, status: response.status, body };
  }

  async function send(
    to: string,
    payload: object,
    description: string,
  ): Promise<WhatsAppSendResult> {
    try {
      const { ok, status, body } = await post({
        recipient_type: "individual",
        to: toWhatsAppNumber(to),
        ...payload,
      });
      const messageId = body.messages?.[0]?.id;
      if (ok && messageId) return { status: "sent", messageId };
      const metaCode = body.error?.code;
      const code = mapWhatsAppError(metaCode, status);
      const message =
        body.error?.error_data?.details ??
        body.error?.message ??
        `WhatsApp answered ${status}`;
      // The number is left out: the log is not where we keep who was sent what.
      log.warn(
        { status, metaCode, code, message, description },
        "WhatsApp send failed",
      );
      return { status: "failed", code, message, metaCode };
    } catch (error) {
      log.warn({ err: error, description }, "WhatsApp unreachable");
      return {
        status: "failed",
        code: "UNAVAILABLE",
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  if (!configured) {
    return {
      mode: "console",
      async sendTemplate(to, template) {
        log.info(
          {
            to,
            template: template.name,
            parameters: template.components?.flatMap((component) =>
              component.parameters.map((parameter) => parameter.text),
            ),
          },
          "[DEV] WhatsApp template (console mode, nothing sent)",
        );
        return { status: "logged" };
      },
      async sendText(to, body) {
        log.info(
          { to, body },
          "[DEV] WhatsApp text (console mode, nothing sent)",
        );
        return { status: "logged" };
      },
      async markRead() {
        return true;
      },
    };
  }

  return {
    mode: "cloud",
    sendTemplate: async (to, template, options) =>
      await send(
        to,
        {
          ...referenceOf(options),
          type: "template",
          template: {
            name: template.name,
            language: { code: template.language },
            ...(template.components?.length
              ? {
                  // The carousel has cards and no parameters of its own.
                  components: template.components.map(
                    ({ parameters, ...component }) => ({
                      ...component,
                      ...(component.type === "carousel" ? {} : { parameters }),
                    }),
                  ),
                }
              : {}),
          },
        },
        `template ${template.name}`,
      ),
    sendText: async (to, body, options) =>
      await send(
        to,
        {
          ...referenceOf(options),
          type: "text",
          text: { preview_url: false, body },
        },
        "text",
      ),
    async markRead(messageId) {
      try {
        const { ok } = await post({ status: "read", message_id: messageId });
        return ok;
      } catch {
        return false;
      }
    },
  };
}
