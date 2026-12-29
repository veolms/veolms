import type { Generated } from "kysely";
import type { Json } from "./json.schema.ts";

/** Outgoing webhooks (docs/webhooks-architecture.md). */
export interface OutgoingWebhookEndpointTable {
  id: Generated<string>;
  name: string;
  /** Null once deleted. */
  address_encrypted: string | null;
  host: string;
  event_types: string[];
  send_contact_details: Generated<boolean>;
  state: Generated<"on" | "off" | "held">;
  hold_reason: "failing" | "gone" | "secret_unreadable" | null;
  held_at: Date | null;
  secret_encrypted: string | null;
  previous_secret_encrypted: string | null;
  previous_secret_ends_at: Date | null;
  /** The first failure since the last success. */
  failing_since: Date | null;
  failures_in_a_row: Generated<number>;
  last_success_at: Date | null;
  /** 0: not resting. Otherwise which of the resting times it is on. */
  rest_step: Generated<number>;
  resting_until: Date | null;
  /** Its last turn: webhooks are served in turn. */
  claimed_at: Date | null;
  rate_window_started_at: Date | null;
  rate_window_count: Generated<number>;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

export interface OutgoingWebhookEventTable {
  id: Generated<string>;
  event_type: string;
  event_version: Generated<number>;
  dedupe_key: string;
  /** The webhooks that wanted it at the moment it happened. */
  endpoint_ids: string[];
  user_id: string | null;
  course_id: string | null;
  facts: Json;
  /** Exactly what is sent, once prepared. */
  body: string | null;
  body_without_contacts: string | null;
  occurred_at: Generated<Date>;
  prepare_tries: Generated<number>;
  prepared_at: Date | null;
  prepare_failed_at: Date | null;
}

export interface OutgoingWebhookDeliveryTable {
  id: Generated<string>;
  event_id: string;
  endpoint_id: string;
  event_type: string;
  reason: Generated<"event" | "resend" | "test">;
  status: Generated<
    "waiting" | "sending" | "delivered" | "failed" | "cancelled"
  >;
  /** Failed tries that count; those of a resting webhook do not. */
  tries: Generated<number>;
  next_try_at: Generated<Date>;
  last_tried_at: Date | null;
  lease_until: Date | null;
  /** A result is saved only by whoever still holds this. */
  lease_token: string | null;
  created_at: Generated<Date>;
  finished_at: Date | null;
}

export interface OutgoingWebhookAttemptTable {
  id: Generated<string>;
  delivery_id: string;
  started_at: Date;
  duration_ms: number;
  response_status: number | null;
  failure: string | null;
  response_text: string | null;
  sent_contact_details: boolean;
}

/** Who finished which course; kept for good. */
export interface CourseCompletionTable {
  user_id: string;
  course_id: string;
  completed_at: Generated<Date>;
}

/** One row: how far the fill with courses finished before got. */
export interface CourseCompletionFillTable {
  id: Generated<boolean>;
  starts_at: Date;
  last_user_id: string | null;
  finished_at: Date | null;
}
