/**
 * Reads Meta's WhatsApp webhook body. Meta sends
 * `{ object: "whatsapp_business_account", entry: [{ changes: [{ field:
 * "messages", value }] }] }`, where `value` carries delivery `statuses` for
 * messages we sent and `messages` people sent us. Anything unexpected is
 * skipped rather than trusted.
 */

import type { WhatsAppChatMessageType } from "@veolms/contracts";
import type { WhatsAppMedia } from "@veolms/database";

export interface WebhookStatus {
  waMessageId: string;
  /** What we sent along with the message, to know it by. */
  reference?: string | undefined;
  /** The number it went to, E.164, as Meta writes it. */
  phoneNo?: string | undefined;
  status: "sent" | "delivered" | "read" | "failed";
  at: Date;
  errorMetaCode?: number | undefined;
  errorMessage?: string | undefined;
}

export interface WebhookIncomingMessage {
  waMessageId: string;
  /** E.164, with the "+". */
  phoneNo: string;
  /** A reaction is no message of its own in a conversation. */
  type: WhatsAppChatMessageType | "reaction";
  /** The words: a text, a button's, a file's caption, a place or contacts. */
  body: string | null;
  /** A file they sent. */
  media?: WhatsAppMedia | undefined;
  /** What a tapped quick-reply button carries, when it was a button. */
  buttonPayload?: string | undefined;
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
  const reference = asString(value.biz_opaque_callback_data);
  const phoneNo = fromWhatsAppNumber(asString(value.recipient_id) ?? "");
  return {
    waMessageId,
    status: status as WebhookStatus["status"],
    at: readTime(value.timestamp),
    ...(reference ? { reference } : {}),
    ...(phoneNo ? { phoneNo } : {}),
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

const MEDIA_TYPES = ["image", "video", "audio", "document", "sticker"] as const;

const record = (value: unknown) => (isRecord(value) ? value : {});

/** What kind a message is, its words and its file. */
function readContent(
  value: Record<string, unknown>,
): Pick<WebhookIncomingMessage, "type" | "body" | "media"> {
  const kind = asString(value.type) ?? (value.button ? "button" : "text");
  switch (kind) {
    case "text":
      return { type: "text", body: asString(record(value.text).body) };
    case "button":
      return { type: "button", body: asString(record(value.button).text) };
    case "interactive": {
      const reply = record(value.interactive);
      const title = asString(
        record(reply.button_reply ?? reply.list_reply).title,
      );
      return title
        ? { type: "button", body: title }
        : { type: "unsupported", body: null };
    }
    case "location": {
      const place = record(value.location);
      const words = [asString(place.name), asString(place.address)]
        .filter(Boolean)
        .join(", ");
      const point =
        typeof place.latitude === "number" &&
        typeof place.longitude === "number"
          ? `${place.latitude}, ${place.longitude}`
          : null;
      return { type: "location", body: words || point };
    }
    case "contacts": {
      const names = asArray(value.contacts)
        .map((contact) => asString(record(record(contact).name).formatted_name))
        .filter(Boolean)
        .join(", ");
      return { type: "contacts", body: names || null };
    }
    case "reaction":
      return { type: "reaction", body: null };
  }
  const type = MEDIA_TYPES.find((media) => media === kind);
  if (!type) return { type: "unsupported", body: null };
  const file = record(value[type]);
  const id = asString(file.id);
  return {
    type,
    body: asString(file.caption),
    ...(id
      ? {
          media: {
            id,
            mimeType: asString(file.mime_type),
            sha256: asString(file.sha256),
            fileName: asString(file.filename)?.slice(0, 255) ?? null,
          },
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
  const buttonPayload = isRecord(value.button)
    ? asString(value.button.payload)
    : null;
  const content = readContent(value);
  return {
    waMessageId,
    phoneNo,
    ...content,
    body: content.body?.slice(0, 4096) ?? null,
    ...(buttonPayload ? { buttonPayload: buttonPayload.slice(0, 256) } : {}),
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

/** What they wrote or tapped; a file's caption or a place's name is not it. */
export const saidWords = ({ type, body }: WebhookIncomingMessage) =>
  type === "text" || type === "button" ? body : null;

const normalise = (text: string | null) =>
  (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z ]/gu, "")
    .replace(/\s+/gu, " ");

const OPT_OUT_WORDS = new Set([
  "stop",
  "stop all",
  // The quick reply on our offers.
  "stop promotions",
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

/** Meta telling us about a template: its review, quality or category. */
export interface WebhookTemplateEvent {
  field:
    | "message_template_status_update"
    | "message_template_quality_update"
    | "template_category_update";
  /** The messaging account (WABA) it happened in. */
  businessAccountId: string;
  templateId: string | null;
  name: string | null;
  language: string | null;
  /** Meta's value, as sent. */
  value: Record<string, unknown>;
}

const TEMPLATE_FIELDS = new Set([
  "message_template_status_update",
  "message_template_quality_update",
  "template_category_update",
]);

/** A person turning our marketing messages off or on inside WhatsApp. */
export interface WebhookPreference {
  phoneNumberId: string | null;
  phoneNo: string;
  value: "stop" | "resume";
  at: Date;
}

function changesOf(
  payload: unknown,
): { entryId: string; field: string; value: Record<string, unknown> }[] {
  if (!isRecord(payload) || payload.object !== "whatsapp_business_account") {
    return [];
  }
  return asArray(payload.entry)
    .filter(isRecord)
    .flatMap((entry) =>
      asArray(entry.changes)
        .filter(isRecord)
        .map((change) => ({
          entryId: String(entry.id ?? ""),
          field: asString(change.field) ?? "",
          value: isRecord(change.value) ? change.value : {},
        })),
    );
}

/** Template events carry no phone number, only the account. */
export function readTemplateEvents(payload: unknown): WebhookTemplateEvent[] {
  return changesOf(payload)
    .filter((change) => TEMPLATE_FIELDS.has(change.field))
    .map(({ entryId, field, value }) => ({
      field: field as WebhookTemplateEvent["field"],
      businessAccountId: entryId,
      // Meta sends the ID as a number.
      templateId:
        value.message_template_id === undefined
          ? null
          : String(value.message_template_id),
      name: asString(value.message_template_name),
      language: asString(value.message_template_language),
      value,
    }));
}

export function readPreferences(payload: unknown): WebhookPreference[] {
  return changesOf(payload)
    .filter((change) => change.field === "user_preferences")
    .flatMap(({ value }) => {
      const metadata = isRecord(value.metadata) ? value.metadata : {};
      const phoneNumberId = asString(metadata.phone_number_id);
      return asArray(value.user_preferences)
        .filter(isRecord)
        .flatMap((preference) => {
          const waId = asString(preference.wa_id);
          const phoneNo = waId ? fromWhatsAppNumber(waId) : null;
          const choice = preference.value;
          if (
            !phoneNo ||
            preference.category !== "marketing_messages" ||
            (choice !== "stop" && choice !== "resume")
          ) {
            return [];
          }
          return [
            {
              phoneNumberId,
              phoneNo,
              value: choice as "stop" | "resume",
              at: readTime(preference.timestamp),
            },
          ];
        });
    });
}

/** Where a delivery names a person, and the field with their number. */
const NAMED_IN = {
  contacts: "wa_id",
  messages: "from",
  statuses: "recipient_id",
  user_preferences: "wa_id",
} as const;

/**
 * A delivery without one person's messages, statuses and choices; null when
 * nothing else was in it. Others' entries stay as they are.
 */
export function withoutWhatsAppNumber(
  payload: unknown,
  phoneNo: string,
): Record<string, unknown> | null {
  if (!isRecord(payload)) return null;
  const entries = asArray(payload.entry).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const changes = asArray(entry.changes).flatMap((change) => {
      if (!isRecord(change) || !isRecord(change.value)) return [change];
      const value = { ...change.value };
      let removed = false;
      let left = false;
      for (const [list, field] of Object.entries(NAMED_IN)) {
        if (!Array.isArray(value[list])) continue;
        const all: unknown[] = value[list];
        const others = all.filter(
          (item) =>
            !isRecord(item) ||
            fromWhatsAppNumber(asString(item[field]) ?? "") !== phoneNo,
        );
        removed ||= others.length < all.length;
        left ||= others.length > 0;
        value[list] = others;
      }
      return removed && !left ? [] : [{ ...change, value }];
    });
    return changes.length > 0 ? [{ ...entry, changes }] : [];
  });
  return entries.length > 0 ? { ...payload, entry: entries } : null;
}
