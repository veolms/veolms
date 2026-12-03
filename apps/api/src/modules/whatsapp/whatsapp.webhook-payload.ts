/**
 * Reads Meta's WhatsApp webhook body. Meta sends
 * `{ object: "whatsapp_business_account", entry: [{ changes: [{ field:
 * "messages", value }] }] }`, where `value` carries delivery `statuses` for
 * messages we sent and `messages` people sent us. Anything unexpected is
 * skipped rather than trusted.
 */

export interface WebhookStatus {
  waMessageId: string;
  status: "sent" | "delivered" | "read" | "failed";
  at: Date;
  errorMetaCode?: number | undefined;
  errorMessage?: string | undefined;
}

export interface WebhookIncomingMessage {
  waMessageId: string;
  /** E.164, with the "+". */
  phoneNo: string;
  /** The text, or a button's text; null for media and other kinds. */
  body: string | null;
  at: Date;
}

export interface WebhookChange {
  phoneNumberId: string | null;
  statuses: WebhookStatus[];
  messages: WebhookIncomingMessage[];
  /** WhatsApp profile names by number. */
  profileNames: Map<string, string>;
}

const STATUSES = new Set(["sent", "delivered", "read", "failed"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

const asString = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

/** Meta's numbers are digits without "+"; ours are E.164. */
export function fromWhatsAppNumber(waId: string): string | null {
  const digits = waId.replace(/\D/gu, "");
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

/** Meta's timestamps are Unix seconds, as strings. */
function readTime(value: unknown): Date {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000)
    : new Date();
}

function readStatus(value: unknown): WebhookStatus | null {
  if (!isRecord(value)) return null;
  const waMessageId = asString(value.id);
  const status = asString(value.status);
  if (!waMessageId || !status || !STATUSES.has(status)) return null;
  const error = asArray(value.errors).find(isRecord);
  const errorData = isRecord(error?.error_data) ? error.error_data : undefined;
  return {
    waMessageId,
    status: status as WebhookStatus["status"],
    at: readTime(value.timestamp),
    ...(error
      ? {
          errorMetaCode:
            typeof error.code === "number" ? error.code : undefined,
          errorMessage:
            asString(errorData?.details) ??
            asString(error.message) ??
            asString(error.title) ??
            undefined,
        }
      : {}),
  };
}

function readMessage(value: unknown): WebhookIncomingMessage | null {
  if (!isRecord(value)) return null;
  const waMessageId = asString(value.id);
  const from = asString(value.from);
  const phoneNo = from ? fromWhatsAppNumber(from) : null;
  if (!waMessageId || !phoneNo) return null;
  const text = isRecord(value.text) ? asString(value.text.body) : null;
  const button = isRecord(value.button) ? asString(value.button.text) : null;
  return {
    waMessageId,
    phoneNo,
    body: (text ?? button)?.slice(0, 4096) ?? null,
    at: readTime(value.timestamp),
  };
}

export function readWebhookPayload(payload: unknown): WebhookChange[] {
  if (!isRecord(payload) || payload.object !== "whatsapp_business_account") {
    return [];
  }
  const changes: WebhookChange[] = [];
  for (const entry of asArray(payload.entry)) {
    if (!isRecord(entry)) continue;
    for (const change of asArray(entry.changes)) {
      if (!isRecord(change) || change.field !== "messages") continue;
      const value = isRecord(change.value) ? change.value : {};
      const metadata = isRecord(value.metadata) ? value.metadata : {};
      const profileNames = new Map<string, string>();
      for (const contact of asArray(value.contacts)) {
        if (!isRecord(contact)) continue;
        const waId = asString(contact.wa_id);
        const phoneNo = waId ? fromWhatsAppNumber(waId) : null;
        const name = isRecord(contact.profile)
          ? asString(contact.profile.name)
          : null;
        if (phoneNo && name) profileNames.set(phoneNo, name.slice(0, 200));
      }
      changes.push({
        phoneNumberId: asString(metadata.phone_number_id),
        statuses: asArray(value.statuses)
          .map(readStatus)
          .filter((status): status is WebhookStatus => status !== null),
        messages: asArray(value.messages)
          .map(readMessage)
          .filter(
            (message): message is WebhookIncomingMessage => message !== null,
          ),
        profileNames,
      });
    }
  }
  return changes;
}

const normalise = (text: string | null) =>
  (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z ]/gu, "")
    .replace(/\s+/gu, " ");

const OPT_OUT_WORDS = new Set([
  "stop",
  "stop all",
  "unsubscribe",
  "opt out",
  "optout",
  "cancel",
]);
const OPT_IN_WORDS = new Set(["start", "subscribe", "opt in", "optin"]);

/** A reply asking for no more marketing messages ("STOP", "unsubscribe"). */
export const isOptOutText = (text: string | null) =>
  OPT_OUT_WORDS.has(normalise(text));

/** A reply asking for marketing messages again ("START"). */
export const isOptInText = (text: string | null) =>
  OPT_IN_WORDS.has(normalise(text));
