import type { ColumnType, Generated } from "kysely";
import type { Json } from "./json.schema.ts";

export type NotificationCategory =
  "transactional" | "social" | "learning" | "system";
export type NotificationChannel = "in_app" | "email" | "push";
export type NotificationDeliveryStatus =
  "pending" | "processing" | "sent" | "failed" | "skipped";
/**
 * Which queue an email waits in. `transactional` mail (caused by one
 * person's own action) is always sent before `bulk` mail (sent to everyone
 * in a course, or to many people at once), which goes out a few at a time.
 */
export type NotificationDeliveryLane = "transactional" | "bulk";

export interface NotificationTable {
  id: string;
  source_event_id: string;
  recipient_user_id: string;
  type: string;
  category: NotificationCategory;
  title: string;
  body: string;
  deep_link: string | null;
  read_at: Date | null;
  archived_at: Date | null;
  /** Sent at once even in quiet hours (security, account suspended). */
  breaks_quiet_hours: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface NotificationDeliveryTable {
  id: string;
  /** Null for a digest delivery; the delivery targets one or the other. */
  notification_id: string | null;
  digest_id: string | null;
  /**
   * The digest that replaced this skipped original delivery, so a rollback
   * handback can requeue only originals belonging to an unsent digest.
   */
  replaced_by_digest_id: Generated<string | null>;
  channel: NotificationChannel;
  status: NotificationDeliveryStatus;
  lane: Generated<NotificationDeliveryLane>;
  destination: string | null;
  payload: Json | null;
  attempt_count: Generated<number>;
  next_attempt_at: Generated<Date>;
  /** The sender's own retry deadline while a quiet-hours hold is applied. */
  quiet_hours_prior_next_attempt_at: Date | null;
  locked_until: Date | null;
  provider_message_id: string | null;
  last_error: string | null;
  sent_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * The student's recurring daily quiet-hours schedule, one row per user.
 * Quiet hours run every local day from `start_time` until `end_time`
 * (both `time` values in the user's `timezone`, which may cross midnight).
 * Turning the schedule off keeps this row so re-enabling restores it.
 */
export interface NotificationQuietHoursScheduleTable {
  user_id: string;
  /** IANA id (validated at the API layer against pg_timezone_names). */
  timezone: string;
  /** Local wall-clock start, HH:mm. */
  start_time: string;
  /** Local wall-clock end, HH:mm. May be earlier than start_time (overnight). */
  end_time: string;
  enabled: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type NotificationQuietHoursOverrideKind = "today" | "duration";

/**
 * A temporary override of the recurring schedule.
 *
 * `today`: quiet hours are skipped for the student's local calendar day
 * (`local_date`). One row per (user, local_date), created idempotently. Its
 * `expires_at` is the end of that day's quiet window when later than the
 * next local midnight, so it also finishes suppressing a window that
 * started the previous day and continues into this one. Such a window's
 * digest is still generated at its original end.
 *
 * `duration`: quiet hours are skipped until `expires_at` (an absolute
 * instant). Extending an active duration updates `expires_at` instead of
 * adding a second row, so at most one active duration override exists.
 *
 * Expired rows stay for a retention window so the finalizer can still tell
 * which notifications arrived during an override (and must not be skipped
 * or digested as held); the worker removes old ones.
 */
export interface NotificationQuietHoursOverrideTable {
  id: string;
  user_id: string;
  kind: NotificationQuietHoursOverrideKind;
  /**
   * The covered local calendar day for `today`; null for `duration`.
   * Read as a `Date` (Postgres `date`); written as `YYYY-MM-DD`.
   */
  local_date: ColumnType<Date, string, Date> | null;
  starts_at: Date;
  /** Absolute expiry (always in the future while active). */
  expires_at: Date;
  /**
   * When the learner cancelled this override ("resume quiet hours"), null
   * while it is live. The row (and its `starts_at`..`expires_at` interval)
   * is kept after cancellation so claims and the finalizer can still tell
   * which notifications arrived during the override; only new notifications
   * stop being released. Live coverage ends here.
   */
  ended_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type NotificationQuietHoursOccurrenceStatus = "open" | "digested";

/**
 * One quiet-hours window, made durable by the worker the first time the
 * schedule is active in it. `scheduled_start_at`/`scheduled_end_at` are
 * absolute instants computed in the user's timezone, so an overnight
 * window is a single occurrence spanning two calendar days and a DST
 * transition changes the end instant without creating extra occurrences.
 *
 * Lifecycle: `open` while suppression is in force; the finalizer skips
 * held originals, builds the per-channel digests and moves the row to
 * `digested` in one transaction, freeing the (user_id, local_date) slot
 * for the next day's window.
 */
export interface NotificationQuietHoursOccurrenceTable {
  id: string;
  user_id: string;
  /** The local calendar day the window starts on (YYYY-MM-DD on write). */
  local_date: ColumnType<Date, string, Date>;
  scheduled_start_at: Date;
  scheduled_end_at: Date;
  status: NotificationQuietHoursOccurrenceStatus;
  /** When suppression actually stopped (the window's end, or the moment
   * the schedule was disabled/edited out of the window); null while open. */
  ended_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type NotificationDigestChannel = "email" | "push";

/** One durable digest per quiet-hours occurrence and external channel. */
export interface NotificationDigestTable {
  id: string;
  occurrence_id: string;
  channel: NotificationDigestChannel;
  notification_count: number;
  /** "bulk" when every held email item was bulk-lane mail; else
   * "transactional". Kept so a recreated delivery honors the lane policy. */
  lane: Generated<"transactional" | "bulk">;
  /**
   * The stored address of the original email deliveries this digest replaces.
   * Digest delivery and crash recovery use this address, never a fresh Auth
   * lookup, so content queued for one address is not redirected to a newly
   * entered address. Null for push digests.
   */
  destination: string | null;
  payload: Json;
  created_at: Generated<Date>;
}

export interface NotificationPreferenceTable {
  user_id: string;
  notification_type: string;
  channel: NotificationChannel;
  enabled: boolean;
}

export type EmailSuppressionReason = "hard_bounce" | "complaint" | "manual";

/** An address never to send to again (lower-cased). */
export interface EmailSuppressionTable {
  email: string;
  reason: EmailSuppressionReason;
  /** What reported it: "smtp", "webhook:<provider>", "admin". */
  source: string;
  detail: string | null;
  created_at: Generated<Date>;
}

export type PushPlatform = "android" | "ios" | "web";
export type PushDeliverySource = "notification" | "chat" | "digest";

/**
 * One app install that can receive pushes, keyed by its Firebase
 * Installation ID, or one browser (platform web, fid "web:" + endpoint hash).
 */
export interface PushDeviceTable {
  id: string;
  user_id: string;
  fid: string;
  /** Android package name or iOS bundle identifier. */
  application_id: string;
  platform: PushPlatform;
  app_version: string | null;
  device_label: string | null;
  session_id: string | null;
  push_allowed: Generated<boolean>;
  failure_count: Generated<number>;
  last_error: string | null;
  created_at: Generated<Date>;
  last_seen_at: Generated<Date>;
  last_success_at: Date | null;
  /** Browsers only: the push subscription (endpoint and its keys). */
  web_endpoint: string | null;
  web_p256dh: string | null;
  web_auth: string | null;
}

export type PushActionScope = "chat.reply" | "chat.read";
export type PushActionRevokedReason = "superseded" | "read" | "rotated";

/**
 * A single-use token in one chat push to one phone: lets the app's native
 * code reply or mark that chat read without the session. Only its hash is
 * stored.
 */
export interface PushActionTokenTable {
  id: Generated<string>;
  /** SHA-256 of the token, hex. */
  token_hash: string;
  user_id: string;
  push_device_id: string;
  session_id: string;
  room_id: string;
  /** The message it was issued for. */
  seq: ColumnType<string, number | string, number | string>;
  /** Stale once the user's chat is read up to this seq. */
  stale_from_seq: ColumnType<string, number | string, number | string>;
  scopes: PushActionScope[];
  created_at: Generated<Date>;
  expires_at: Date;
  used_at: Date | null;
  used_client_id: string | null;
  revoked_at: Date | null;
  revoked_reason: PushActionRevokedReason | null;
}

/** The push queue: one row per message per user. */
export interface PushDeliveryTable {
  id: string;
  user_id: string;
  source: PushDeliverySource;
  notification_id: string | null;
  /**
   * The digest that consolidated this skipped original push, so a rollback
   * handback requeues only originals belonging to an unsent digest.
   */
  replaced_by_digest_id: Generated<string | null>;
  dedupe_key: string;
  payload: Json;
  status: Generated<NotificationDeliveryStatus>;
  /** Installs still to receive it; null until sending starts (= all). */
  pending_device_ids: string[] | null;
  attempt_count: Generated<number>;
  next_attempt_at: Generated<Date>;
  /** The sender's own retry deadline while a quiet-hours hold is applied. */
  quiet_hours_prior_next_attempt_at: Date | null;
  locked_until: Date | null;
  last_error: string | null;
  sent_at: Date | null;
  expires_at: Date;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
