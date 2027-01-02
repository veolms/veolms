import type { WhatsAppChatMessageType } from "@veolms/contracts";
import type { ColumnType, Generated, JSONColumnType } from "kysely";

export type WhatsAppMessageDirection = "outgoing" | "incoming";
export type WhatsAppMessageKind = "otp" | "utility" | "marketing" | "service";
export type WhatsAppMessageStatus =
  | "pending"
  | "accepted"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "received";

/** A file someone sent us, kept so it can be fetched from Meta later. */
export interface WhatsAppMedia {
  /** Meta's media id. */
  id: string;
  mimeType: string | null;
  sha256: string | null;
  fileName: string | null;
}

/**
 * A WhatsApp message sent or received, with its latest delivery state. A
 * verification code's text is never stored: `body` is null for codes.
 */
export interface WhatsAppMessageTable {
  id: Generated<string>;
  /** Meta's message ID ("wamid..."); null when Meta refused the send. */
  wa_message_id: string | null;
  direction: WhatsAppMessageDirection;
  /** E.164, with the "+". */
  phone_no: string;
  user_id: string | null;
  kind: WhatsAppMessageKind;
  /** What it was for, e.g. the OTP purpose "phone_verification". */
  purpose: string | null;
  template_name: string | null;
  body: string | null;
  status: WhatsAppMessageStatus;
  /** Our own error name (WhatsAppErrorCode). */
  error_code: string | null;
  error_meta_code: number | null;
  error_message: string | null;
  /** When Meta reported the current status. */
  status_at: Date | null;
  message_type: ColumnType<
    WhatsAppChatMessageType,
    WhatsAppChatMessageType | undefined,
    never
  >;
  media: ColumnType<WhatsAppMedia | null, string | null | undefined, never>;
  /** The staff member who wrote it in Chat. */
  sent_by: ColumnType<string | null, string | null | undefined, never>;
  /** The writer's own id for it: sent again with it, it goes out once. */
  client_id: ColumnType<string | null, string | null | undefined, never>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** One webhook delivery from Meta, as it arrived. Kept 30 days. */
export interface WhatsAppWebhookEventTable {
  id: Generated<string>;
  payload: JSONColumnType<Record<string, unknown>>;
  received_at: Generated<Date>;
  processed_at: Date | null;
  attempts: Generated<number>;
  last_error: string | null;
}

/** One WhatsApp number we have talked to. */
export interface WhatsAppContactTable {
  phone_no: string;
  user_id: string | null;
  profile_name: string | null;
  marketing_opted_in_at: Date | null;
  marketing_opted_out_at: Date | null;
  /** The 24-hour customer-service window runs from here. */
  last_incoming_at: Date | null;
  /** The chat's address, so a number is never in one. */
  id: Generated<string>;
  /** The newest thing said in the chat: the inbox's order. */
  last_message_at: ColumnType<Date | null, Date | null | undefined, Date>;
  /** Theirs since anyone on the team last looked. */
  unread_count: Generated<number>;
  /** They said something that no reply of ours has followed. */
  needs_reply: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Stops of people whose account was deleted: a keyed hash, no number. */
export interface WhatsAppOptoutMarkerTable {
  phone_hash: string;
  /** When they said stop. Null on a marker from before this was kept. */
  stopped_at: Date | null;
}

/**
 * A message template as Meta knows it. `draft` is our own shape
 * (`WhatsAppTemplateDraft` in contracts); null when it was made in Meta with
 * parts we do not support.
 */
export interface WhatsAppTemplateTable {
  id: Generated<string>;
  /** Null while it is only a draft here. */
  meta_template_id: string | null;
  name: string;
  language: string;
  category: "marketing" | "utility" | "authentication";
  kind: "standard" | "limited_time_offer" | "carousel" | "one_time_passcode";
  draft: ColumnType<unknown, string | null, string | null>;
  /** Meta's components as last seen. */
  components: ColumnType<unknown, string | undefined, string>;
  status: Generated<WhatsAppTemplateRowStatus>;
  quality: Generated<"unknown" | "green" | "yellow" | "red">;
  rejection_reason: string | null;
  status_detail: string | null;
  header_media_url: string | null;
  submitted_at: Date | null;
  /** When it was edited at Meta, for Meta's edit limit. */
  edited_at: Generated<Date[]>;
  last_synced_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** The row stays as our record once Meta has deleted the template. */
  deleted_at: Date | null;
  /** Null when it was deleted in Meta, not from here. */
  deleted_by: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
}

export type WhatsAppTemplateRowStatus =
  | "draft"
  | "pending"
  | "approved"
  | "rejected"
  | "paused"
  | "disabled"
  | "in_appeal"
  | "archived"
  | "locked"
  | "limit_exceeded"
  | "pending_deletion";

export type WhatsAppCampaignRowStatus =
  "draft" | "scheduled" | "sending" | "paused" | "sent" | "cancelled";

export interface WhatsAppCampaignTable {
  id: Generated<string>;
  name: string;
  description: Generated<string>;
  template_id: string;
  variables: ColumnType<unknown, string, string>;
  audience: ColumnType<unknown, string, string>;
  status: Generated<WhatsAppCampaignRowStatus>;
  pause_reason: string | null;
  scheduled_at: Date | null;
  started_at: Date | null;
  finished_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

export type WhatsAppRecipientRowStatus =
  "pending" | "sending" | "sent" | "delivered" | "read" | "failed" | "skipped";

export interface WhatsAppCampaignRecipientTable {
  id: Generated<string>;
  campaign_id: string;
  /** Null for someone from a list; then `person_id` is their place in it. */
  user_id: string | null;
  person_id: ColumnType<string | null, string | null | undefined, never>;
  person_name: ColumnType<string | null, string | null | undefined, never>;
  phone_no: string;
  status: Generated<WhatsAppRecipientRowStatus>;
  wa_message_id: string | null;
  due_at: Generated<Date>;
  /** Set while a send is under way; kept when its outcome is unknown. */
  locked_until: Date | null;
  attempt_count: Generated<number>;
  sent_at: Date | null;
  delivered_at: Date | null;
  read_at: Date | null;
  /** The first tap on one of its tracked links. */
  clicked_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  click_count: Generated<number>;
  replied_at: Date | null;
  stopped_at: Date | null;
  error_code: string | null;
  last_error: string | null;
}

/** A file uploaded for a template's header. */
export interface WhatsAppTemplateMediaTable {
  id: Generated<string>;
  kind: "image" | "video" | "document";
  content_type: string;
  size: ColumnType<string, number, number>;
  file_name: string;
  storage_key: string;
  url: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  completed_at: Date | null;
}
