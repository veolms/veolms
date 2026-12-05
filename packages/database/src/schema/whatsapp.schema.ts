import type { Generated, JSONColumnType } from "kysely";

export type WhatsAppMessageDirection = "outgoing" | "incoming";
export type WhatsAppMessageKind = "otp" | "utility" | "marketing" | "service";
export type WhatsAppMessageStatus =
  "accepted" | "sent" | "delivered" | "read" | "failed" | "received";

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
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
