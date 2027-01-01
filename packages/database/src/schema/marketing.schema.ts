import type { ColumnType, Generated, JSONColumnType } from "kysely";

export type MarketingEmailKind = "broadcast" | "automation";

export type MarketingEmailStatus =
  | "draft"
  | "scheduled"
  | "sending"
  | "sent"
  | "cancelled"
  | "active"
  | "paused";

export type MarketingRecipientStatus =
  "pending" | "sent" | "failed" | "skipped";

/**
 * A broadcast, or the email of one ready automation
 * (creator-features/34-email-marketing-plan.md). `blocks`, `audience` and
 * `settings` are checked by the contracts' schemas on the way in.
 */
export interface MarketingEmailTable {
  id: Generated<string>;
  kind: MarketingEmailKind;
  automation_key: string | null;
  /** Which email of an automation sequence this is (1 or 2). */
  step: Generated<number>;
  name: string;
  description: Generated<string>;
  subject: Generated<string>;
  preheader: Generated<string>;
  blocks: JSONColumnType<unknown[], string | undefined, string>;
  design: JSONColumnType<Record<string, unknown>, string | undefined, string>;
  audience: JSONColumnType<
    Record<string, unknown> | null,
    string | null,
    string | null
  >;
  settings: JSONColumnType<
    Record<string, unknown> | null,
    string | null,
    string | null
  >;
  status: MarketingEmailStatus;
  scheduled_at: Date | null;
  started_at: Date | null;
  finished_at: Date | null;
  enabled_at: Date | null;
  resend_of: string | null;
  /** Why a send stopped by itself. */
  pause_reason: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

/** The academy's own email templates; each use keeps a copy. */
export interface MarketingEmailTemplateTable {
  id: Generated<string>;
  name: string;
  subject: string;
  preheader: string;
  blocks: JSONColumnType<unknown[], string, string>;
  design: JSONColumnType<Record<string, unknown>, string, string>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

/** A saved list of people from outside the academy. */
export interface MarketingListTable {
  id: Generated<string>;
  name: string;
  source: "csv" | "json" | "manual";
  /** Who confirmed that these people agreed to get messages. */
  consent_confirmed_by: string | null;
  consent_confirmed_at: Generated<Date>;
  created_at: Generated<Date>;
}

export interface MarketingListPersonTable {
  id: Generated<string>;
  list_id: string;
  name: Generated<string>;
  /** Lower case. */
  email: string | null;
  /** E.164, with the "+". */
  phone_no: string | null;
  created_at: Generated<Date>;
}

/** Addresses outside any account that want no more marketing email. */
export interface MarketingEmailOptoutTable {
  email: string;
  opted_out_at: Generated<Date>;
}

/** The same for people whose account was deleted: a keyed hash, no address. */
export interface MarketingOptoutMarkerTable {
  email_hash: string;
}

/** One person's copy of a marketing email: the send queue and the report. */
export interface MarketingEmailRecipientTable {
  id: Generated<string>;
  email_id: string;
  /** Null for someone from a list; then `person_id` is their place in it. */
  user_id: string | null;
  person_id: ColumnType<string | null, string | null | undefined, never>;
  person_name: ColumnType<string | null, string | null | undefined, never>;
  email: string;
  course_id: string | null;
  /** The unpaid order a checkout reminder is about; null for other rows. */
  order_id: string | null;
  step: Generated<number>;
  skip_reason: string | null;
  coupon_id: string | null;
  status: Generated<MarketingRecipientStatus>;
  due_at: Generated<Date>;
  attempt_count: Generated<number>;
  locked_until: Date | null;
  sent_at: Date | null;
  /** As the mail provider reports it; null while it says nothing. */
  delivered_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  bounced_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  /** "hard": the address will never work. */
  bounce_type: ColumnType<
    "hard" | "soft" | null,
    "hard" | "soft" | null | undefined,
    "hard" | "soft" | null
  >;
  /** Marked as spam. */
  complained_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  opened_at: Date | null;
  clicked_at: Date | null;
  unsubscribed_at: Date | null;
  last_error: string | null;
  created_at: ColumnType<Date, Date | undefined, never>;
}
