import crypto from "node:crypto";

import type {
  Notification,
  NotificationListQuery,
  NotificationListResponse,
  NotificationPreference,
  NotificationQuietHoursOverride,
  NotificationQuietHoursState,
  NotificationQuietHoursSchedule,
  NotificationReadState,
  NotificationSummary,
  OptionalNotificationGroup,
  UpdateNotificationPreferences,
  UpsertNotificationQuietHours,
} from "@veolms/contracts";
import {
  isKnownNotificationPreferenceType,
  LEGACY_NOTIFICATION_TYPE_ALIASES,
  NOTIFICATION_QUIET_HOURS_DURATION_MINUTES,
  OPTIONAL_NOTIFICATION_GROUP_LABELS,
  OPTIONAL_NOTIFICATION_GROUPS,
} from "@veolms/contracts";
import type { Database, DatabaseExecutor, Json } from "@veolms/database";
import { sql, type Kysely, type Transaction } from "kysely";

import type { ClaimedOutboxEvent } from "../../events/outbox.repository.ts";
import * as outboxRepository from "../../events/outbox.repository.ts";
import { AppError } from "../../lib/errors.ts";
import { encodeNotificationSignal } from "./notification-signal.ts";
import { loadEmailBrand } from "./notification-email-brand.ts";
import * as notificationRepository from "./notifications.repository.ts";
import * as quietHoursRepository from "./notification-quiet-hours.repository.ts";
import type {
  HeldEmailNotification,
  HeldPushNotification,
  NotificationQuietHoursOccurrenceRow,
  NotificationQuietHoursScheduleRow,
  QuietHoursRecipientDirectory,
} from "./notification-quiet-hours.repository.ts";
import {
  buildNotificationDigestEmail,
  buildNotificationDigestPush,
  NOTIFICATION_DIGEST_PUSH_TTL_SECONDS,
  type DigestNotificationItem,
} from "./notification-digest.ts";
import { clampText } from "../../lib/text.ts";
import {
  NOTIFICATION_BODY_MAX,
  NOTIFICATION_TITLE_MAX,
  renderNotificationTemplate,
} from "./notifications.templates.ts";
import type {
  ChatMessagePush,
  ChatPushSource,
  NotificationIntent,
  NotificationRecipientDirectory,
} from "./notifications.types.ts";
import type { NotificationChannel } from "@veolms/database";
import { listSuppressedEmails } from "./email-suppressions.repository.ts";
import {
  readUnsubscribeToken,
  unsubscribeHeaders,
  unsubscribeUrlFor,
  withUnsubscribeFooter,
} from "./email-unsubscribe.ts";
import { insertPushDeliveries } from "./push/push-deliveries.repository.ts";
import { listUsersWithPushDevices } from "./push/push-devices.repository.ts";
import {
  CHAT_MESSAGE_PUSH_TYPE,
  chatPushDeliveries,
  isPushedType,
  notificationPushDelivery,
} from "./push/push-payloads.ts";

export interface NotificationService {
  list(
    userId: string,
    query: NotificationListQuery,
  ): Promise<NotificationListResponse>;
  getSummary(userId: string): Promise<NotificationSummary>;
  markRead(
    userId: string,
    notificationId: string,
  ): Promise<NotificationReadState>;
  markUnread(
    userId: string,
    notificationId: string,
  ): Promise<NotificationReadState>;
  markAllRead(
    userId: string,
    ageMs?: number,
  ): Promise<{ updatedCount: number }>;
  archive(userId: string, notificationId: string): Promise<{ archived: true }>;
  getPreferences(
    userId: string,
  ): Promise<{ preferences: NotificationPreference[] }>;
  updatePreferences(
    userId: string,
    input: UpdateNotificationPreferences,
  ): Promise<{ preferences: NotificationPreference[] }>;
  getQuietHoursState(userId: string): Promise<NotificationQuietHoursState>;
  upsertQuietHoursSchedule(
    userId: string,
    input: UpsertNotificationQuietHours,
  ): Promise<NotificationQuietHoursState>;
  disableQuietHours(userId: string): Promise<NotificationQuietHoursState>;
  setQuietHoursOverride(
    userId: string,
    input: NotificationQuietHoursOverride,
  ): Promise<NotificationQuietHoursState>;
  removeQuietHoursOverride(
    userId: string,
  ): Promise<NotificationQuietHoursState>;
  /**
   * Worker pass: opens windows that are now in force, finalizes windows whose
   * scheduled end passed (digests + held-original skips), expires/cleans
   * overrides, and recreates any missing digest deliveries.
   */
  processQuietHours(input?: {
    limit?: number;
  }): Promise<NotificationQuietHoursProcessingResult>;
  /** Rings once per chat for messages held through quiet hours now over. */
  releaseHeldChats(chat: ChatPushSource): Promise<void>;
  /** See the implementation: null for an invalid or expired link. */
  unsubscribeByToken(
    token: string,
  ): Promise<{ group: OptionalNotificationGroup } | null>;
  processClaimedEvent(
    event: ClaimedOutboxEvent,
    intents: NotificationIntent[],
    recipients: NotificationRecipientDirectory,
  ): Promise<ProcessedNotificationEvent>;
  /**
   * Queues the phone pushes for one chat message (`chat.message_sent`) and
   * marks the event processed. Null `message`: nothing to push.
   */
  processChatMessageEvent(
    event: ClaimedOutboxEvent,
    message: ChatMessagePush | null,
  ): Promise<{ queued: number }>;
  /**
   * Tells every API process that these users' notifications changed, so
   * their open notification streams refetch. Call after the change commits.
   */
  signalUsersChanged(userIds: readonly string[]): Promise<void>;
}

export interface ProcessedNotificationEvent {
  created: number;
  skipped: number;
  /** Users who got a notification, to be told over the stream. */
  notifiedUserIds: string[];
}

export interface NotificationQuietHoursProcessingResult {
  /** Windows that began suppressing in this pass. */
  opened: number;
  /** Open windows whose scheduled end passed and were finalized. */
  finalized: number;
  /** New durable email/push digest artifacts created by those endings. */
  emailDigests: number;
  pushDigests: number;
  /** Missing digest deliveries recreated by the crash recovery pass. */
  recovered: number;
  /** Expired override rows cleaned up. */
  overridesExpired: number;
  /**
   * True when schedule opening failed or was incomplete this pass, so the
   * following claims must hold originals for enabled schedules fail-closed.
   */
  openingIncomplete: boolean;
  /**
   * Accounts whose current-window coverage could not be established this
   * pass. Empty while `openingIncomplete` is true means the pass failed
   * before the affected accounts could be identified.
   */
  openingIncompleteUserIds: string[];
}

/** One global finalizer at a time across API processes (transaction-scoped). */
const QUIET_HOURS_FINALIZER_LOCK_KEY = 681_260_131;
/** Bounded page size for scans of held originals at finalization. */
const QUIET_HOURS_HELD_PAGE_SIZE = 200;
/** How far back the digest-delivery crash recovery pass looks. */
const DIGEST_RECOVERY_LOOKBACK_MS = 24 * 60 * 60 * 1000;
/** How long expired override rows are kept after their expiry. */
const OVERRIDE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const HELD_DELIVERY_SKIP_REASON = "Suppressed during notification quiet hours";

type DigestChannel = "email" | "push";

/** A timezone id the API accepts, or null when unknown/invalid. */
function canonicalTimeZone(timeZone: string): string | null {
  try {
    return (
      new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions()
        .timeZone || null
    );
  } catch {
    return null;
  }
}

function presentSchedule(
  row: NotificationQuietHoursScheduleRow,
): NotificationQuietHoursSchedule {
  return {
    enabled: row.enabled,
    timezone: row.timezone,
    // PostgreSQL returns `time` values as HH:MM:SS; the contract wants HH:mm.
    startTime: row.start_time.slice(0, 5),
    endTime: row.end_time.slice(0, 5),
  };
}

/**
 * Resolves the signed-in user's notification preference for one type and
 * channel, including preferences saved under an old type name. Missing means
 * enabled, matching event processing.
 */
async function loadPreferenceChecker(
  database: DatabaseExecutor,
  userId: string,
): Promise<(type: string, channel: DigestChannel) => boolean> {
  const rows = await notificationRepository.getPreferences(database, userId);
  const saved = new Map<string, boolean>();
  for (const row of rows) {
    saved.set(`${row.notification_type}:${row.channel}`, row.enabled);
  }
  return (type, channel) => {
    let enabled = saved.get(`${type}:${channel}`);
    const legacyType = LEGACY_NOTIFICATION_TYPE_ALIASES[type];
    if (enabled === undefined && legacyType) {
      enabled = saved.get(`${legacyType}:${channel}`);
    }
    return enabled ?? true;
  };
}

/** All held originals for one channel, in keyset pages. */
async function collectHeldDigestItems(
  database: DatabaseExecutor,
  input: {
    userId: string;
    effectiveStart: Date;
    effectiveEnd: Date;
    now: Date;
    channel: DigestChannel;
    preferenceEnabled: (type: string, channel: DigestChannel) => boolean;
  },
): Promise<{
  items: DigestNotificationItem[];
  itemDeliveryIds: string[];
  itemDestinations: (string | null)[];
  skipDeliveryIds: string[];
  lane: "transactional" | "bulk";
}> {
  const items: DigestNotificationItem[] = [];
  const itemDeliveryIds: string[] = [];
  const itemDestinations: (string | null)[] = [];
  const skipDeliveryIds: string[] = [];
  let after: { createdAtToken: string; id: string } | undefined;
  // A digest consolidates only bulk-lane mail onto the bulk lane (so the
  // operator's per-cycle cap and lane pause still govern it); any eligible
  // transactional item keeps the digest transactional so a receipt is never
  // held up by a bulk pause. Push digests have no bulk concept.
  let allBulk = true;
  let anyItem = false;
  for (;;) {
    const query = {
      userId: input.userId,
      effectiveStart: input.effectiveStart,
      effectiveEnd: input.effectiveEnd,
      now: input.now,
      limit: QUIET_HOURS_HELD_PAGE_SIZE,
      ...(after ? { after } : {}),
    };
    const page: (HeldEmailNotification | HeldPushNotification)[] =
      input.channel === "email"
        ? await quietHoursRepository.listHeldEmailNotifications(database, query)
        : await quietHoursRepository.listHeldPushNotifications(database, query);
    for (const row of page) {
      if (input.channel === "email") {
        const emailRow = row as HeldEmailNotification;
        // Attachments and calendar invites stay on their own delivery path.
        if (!emailRow.can_consolidate) continue;
        skipDeliveryIds.push(emailRow.delivery_id);
        if (emailRow.read_at || emailRow.archived_at) continue;
      } else {
        const pushRow = row as HeldPushNotification;
        skipDeliveryIds.push(pushRow.delivery_id);
        if (pushRow.read_at || pushRow.archived_at) continue;
      }
      if (!input.preferenceEnabled(row.type, input.channel)) continue;
      if (
        input.channel === "email" &&
        (row as HeldEmailNotification).lane !== "bulk"
      ) {
        allBulk = false;
      }
      anyItem = true;
      items.push({
        id: row.id,
        type: row.type,
        title: row.title,
        body: row.body,
        deepLink: row.deep_link,
        createdAt: row.created_at,
      });
      itemDeliveryIds.push(row.delivery_id);
      itemDestinations.push(
        input.channel === "email"
          ? (row as HeldEmailNotification).destination
          : null,
      );
    }
    if (page.length < QUIET_HOURS_HELD_PAGE_SIZE) break;
    const last = page[page.length - 1]!;
    // The exact database timestamp token (microsecond precision) is the
    // cursor: converting to a JavaScript Date would truncate it and could
    // repeat or skip a whole page of rows that share that timestamp.
    after = { createdAtToken: last.created_at_token, id: last.id };
  }
  return {
    items,
    itemDeliveryIds,
    itemDestinations,
    skipDeliveryIds,
    lane:
      input.channel === "email" && anyItem && allBulk
        ? "bulk"
        : "transactional",
  };
}

interface DecodedCursor {
  createdAt: Date;
  id: string;
}

function encodeCursor(cursor: DecodedCursor): string {
  return Buffer.from(
    JSON.stringify([cursor.createdAt.toISOString(), cursor.id]),
    "utf8",
  ).toString("base64url");
}

function decodeCursor(value: string): DecodedCursor {
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (
      !Array.isArray(decoded) ||
      decoded.length !== 2 ||
      typeof decoded[0] !== "string" ||
      typeof decoded[1] !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
        decoded[1],
      )
    ) {
      throw new Error("Malformed cursor");
    }
    const createdAt = new Date(decoded[0]);
    if (Number.isNaN(createdAt.getTime())) throw new Error("Invalid date");
    return { createdAt, id: decoded[1] };
  } catch {
    throw new AppError(
      400,
      "INVALID_NOTIFICATION_CURSOR",
      "The notification cursor is invalid or expired.",
    );
  }
}

function presentNotification(row: {
  id: string;
  type: string;
  category: "transactional" | "social" | "learning" | "system";
  title: string;
  body: string;
  deep_link: string | null;
  read_at: Date | null;
  created_at: Date;
  thumbnail_url?: string | null;
  thumbnail_media_id?: string | null;
}): Notification {
  return {
    id: row.id,
    type: row.type,
    category: row.category,
    // Rows stored before titles were clamped at write time can be too long.
    title: clampText(row.title, NOTIFICATION_TITLE_MAX),
    body: clampText(row.body, NOTIFICATION_BODY_MAX),
    deepLink: row.deep_link,
    thumbnail:
      row.thumbnail_url || row.thumbnail_media_id
        ? {
            url: row.thumbnail_url ?? null,
            mediaId: row.thumbnail_media_id ?? null,
          }
        : null,
    readAt: row.read_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

function presentReadState(row: {
  id: string;
  read_at: Date | null;
}): NotificationReadState {
  return { id: row.id, readAt: row.read_at?.toISOString() ?? null };
}

export function createNotificationService({
  database,
  pushEnabled = false,
  webPushEnabled = false,
  logger,
}: {
  database: Kysely<Database>;
  /** Queue phone pushes (PUSH_ENABLED and at least one app set up). */
  pushEnabled?: boolean;
  /** Browsers also get chat message pushes (web push is set up). */
  webPushEnabled?: boolean;
  /**
   * Retained for callers; digest destinations now come from the stored
   * original deliveries, never a fresh recipient lookup.
   */
  recipients?: QuietHoursRecipientDirectory;
  /** Worker logger; the HTTP routes leave it out and quiet-hours failures
   * fall back to a structured console warning. */
  logger?: { warn: (object: unknown, message: string) => void };
}): NotificationService {
  const warn = (error: unknown, extra: Record<string, unknown> = {}) => {
    if (logger) {
      logger.warn({ err: error, ...extra }, "Quiet-hours worker step failed");
      return;
    }
    // eslint-disable-next-line no-console
    console.warn(
      JSON.stringify({
        message: "Quiet-hours worker step failed",
        err: error instanceof Error ? error.message : String(error),
        ...extra,
      }),
    );
  };

  /** Logs one account's quiet-hours opening failure without stopping the rest. */
  function logWarningForQuietHours(error: unknown, userId: string) {
    warn(error, { userId });
  }
  async function signalUsersChanged(userIds: readonly string[]) {
    for (const payload of encodeNotificationSignal(userIds)) {
      await notificationRepository.publishSignal(database, payload);
    }
  }

  /**
   * Tells this user's other open tabs and devices that their notifications
   * changed (read, unread, archived), so their badge follows. Best effort:
   * the change is already saved, and those tabs still poll.
   */
  function signalChanged(userId: string) {
    signalUsersChanged([userId]).catch(() => {});
  }

  async function list(
    userId: string,
    query: NotificationListQuery,
  ): Promise<NotificationListResponse> {
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
    const rows = await notificationRepository.findNotifications(database, {
      userId,
      ...(query.type ? { type: query.type } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.unread !== undefined ? { unread: query.unread } : {}),
      ...(query.search ? { search: query.search } : {}),
      ...(query.course ? { course: query.course } : {}),
      ...(cursor ? { cursor } : {}),
      limit: query.limit,
    });
    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const last = pageRows.at(-1);
    return {
      items: pageRows.map(presentNotification),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.created_at, id: last.id })
          : null,
    };
  }

  async function getSummary(userId: string): Promise<NotificationSummary> {
    const row = await notificationRepository.getSummary(database, userId);
    return {
      totalCount: Number(row.total_count),
      unreadCount: Number(row.unread_count),
      mentionCount: Number(row.mention_count),
      learningCount: Number(row.learning_count),
      announcementCount: Number(row.announcement_count),
    };
  }

  async function markRead(
    userId: string,
    notificationId: string,
  ): Promise<NotificationReadState> {
    const row = await notificationRepository.markRead(
      database,
      userId,
      notificationId,
    );
    if (!row) {
      throw new AppError(
        404,
        "NOTIFICATION_NOT_FOUND",
        "Notification not found.",
      );
    }
    signalChanged(userId);
    return presentReadState(row);
  }

  async function markUnread(
    userId: string,
    notificationId: string,
  ): Promise<NotificationReadState> {
    const row = await notificationRepository.markUnread(
      database,
      userId,
      notificationId,
    );
    if (!row) {
      throw new AppError(
        404,
        "NOTIFICATION_NOT_FOUND",
        "Notification not found.",
      );
    }
    signalChanged(userId);
    return presentReadState(row);
  }

  async function markAllRead(userId: string, ageMs = 0) {
    const updatedCount = await notificationRepository.markAllRead(
      database,
      userId,
      new Date(Date.now() - ageMs),
    );
    if (updatedCount > 0) signalChanged(userId);
    return { updatedCount };
  }

  async function archive(userId: string, notificationId: string) {
    if (
      !(await notificationRepository.archive(database, userId, notificationId))
    ) {
      throw new AppError(
        404,
        "NOTIFICATION_NOT_FOUND",
        "Notification not found.",
      );
    }
    signalChanged(userId);
    return { archived: true as const };
  }

  async function getPreferences(userId: string) {
    const rows = await notificationRepository.getPreferences(database, userId);
    return {
      preferences: rows.map((row) => ({
        notificationType: row.notification_type,
        channel: row.channel,
        enabled: row.enabled,
      })),
    };
  }

  async function updatePreferences(
    userId: string,
    input: UpdateNotificationPreferences,
  ) {
    // Only real, optional types can be stored. Arbitrary strings used to be
    // accepted, which let the table grow without bound and hid typos like
    // the settings page toggling names the server never sends.
    const unknown = input.preferences.find(
      (preference) =>
        !isKnownNotificationPreferenceType(preference.notificationType),
    );
    if (unknown) {
      throw new AppError(
        400,
        "UNKNOWN_NOTIFICATION_TYPE",
        `"${unknown.notificationType}" is not a notification type that can be turned on or off.`,
      );
    }

    // One statement for the whole set (the request schema guarantees each
    // type and channel appears once), so it is atomic without a transaction.
    await notificationRepository.upsertPreferences(
      database,
      userId,
      input.preferences,
    );
    return await getPreferences(userId);
  }

  /**
   * Turns off the email group a signed unsubscribe link names, for the
   * person it names. Null when the link is invalid or expired. No sign-in
   * is involved: holding the email is the proof, and the link can only turn
   * emails off.
   */
  async function unsubscribeByToken(
    token: string,
  ): Promise<{ group: OptionalNotificationGroup } | null> {
    const claims = readUnsubscribeToken(token);
    if (!claims) return null;
    if ("address" in claims) {
      await database
        .insertInto("marketing_email_optouts")
        .values({ email: claims.address.toLowerCase() })
        .onConflict((conflict) => conflict.column("email").doNothing())
        .execute();
      return { group: claims.group };
    }
    const types = OPTIONAL_NOTIFICATION_GROUPS[claims.group];
    await database.transaction().execute(async (transaction) => {
      const current = await notificationRepository.getPreferences(
        transaction,
        claims.userId,
      );
      const alreadyOff = types.every((notificationType) =>
        current.some(
          (row) =>
            row.notification_type === notificationType &&
            row.channel === "email" &&
            !row.enabled,
        ),
      );
      await notificationRepository.upsertPreferences(
        transaction,
        claims.userId,
        types.map((notificationType) => ({
          notificationType,
          channel: "email" as const,
          enabled: false,
        })),
      );
      // The team hears about it once: clicking the link again, or the mail
      // client's one-click request after a click, changes nothing.
      if (alreadyOff) return;
      const person = await transaction
        .selectFrom("users")
        .select(["display_name", "username", "email"])
        .where("id", "=", claims.userId)
        .executeTakeFirst();
      if (!person) return;
      const now = new Date();
      await outboxRepository.createEvent(transaction, {
        type: "email.unsubscribed",
        version: 1,
        dedupeKey: `email.unsubscribed:${claims.userId}:${claims.group}:${now.getTime()}`,
        occurredAt: now,
        payload: {
          userId: claims.userId,
          username: person.username,
          name: person.display_name,
          email: person.email,
          group: claims.group,
          groupLabel: OPTIONAL_NOTIFICATION_GROUP_LABELS[claims.group],
        },
      });
    });
    return { group: claims.group };
  }

  async function processClaimedEvent(
    event: ClaimedOutboxEvent,
    intents: NotificationIntent[],
    recipients: NotificationRecipientDirectory,
  ): Promise<ProcessedNotificationEvent> {
    const recipientRecords = new Map<
      string,
      Awaited<ReturnType<typeof recipients.findRecipient>>
    >();
    const recipientIds = [
      ...new Set(intents.map((intent) => intent.recipientUserId)),
    ];
    if (recipients.findRecipients) {
      // One bulk query per 500 recipients instead of one query each — a
      // course-wide announcement fans out to every active enrollee.
      for (let i = 0; i < recipientIds.length; i += 500) {
        const batch = await recipients.findRecipients(
          recipientIds.slice(i, i + 500),
        );
        for (const recipient of batch) {
          recipientRecords.set(recipient.id, recipient);
        }
      }
    } else {
      for (const userId of recipientIds) {
        recipientRecords.set(userId, await recipients.findRecipient(userId));
      }
    }

    // Chunked: a course-wide event used to create its notifications and
    // deliveries for EVERY recipient in one transaction (~4 statements per
    // recipient — tens of thousands of statements for a large course),
    // which could outlive the worker's lease and get re-claimed mid-way.
    // Each chunk commits separately; a crash or lease loss between chunks
    // is safe because notification/delivery inserts are idempotent
    // (ON CONFLICT DO NOTHING on their unique keys), so the retry simply
    // skips what already exists. markProcessed runs once at the end,
    // fenced by the claim lease.
    const CHUNK_SIZE = 200;
    const emailBrand = await loadEmailBrand(database);
    let created = 0;
    let skipped = 0;
    const notifiedUserIds = new Set<string>();
    // Push only to people with a phone that can receive it: one query for
    // the whole event instead of a push row per learner of a big course.
    const anyPushed =
      pushEnabled &&
      intents.some(
        (intent) => intent.push !== false && isPushedType(intent.type),
      );
    const phoneUsers = anyPushed
      ? await listUsersWithPushDevices(database, recipientIds)
      : new Set<string>();
    // Addresses the provider said are dead get no email queued at all.
    const suppressedEmails = await listSuppressedEmails(
      database,
      [...recipientRecords.values()].flatMap((recipient) =>
        recipient?.email ? [recipient.email] : [],
      ),
    );

    // A calendar entry someone already has is moved or removed with the
    // workshop, whether or not they asked for every one.
    const calendarWorkshopId = intents.find((intent) => intent.emailCalendar)
      ?.emailCalendar?.workshopId;
    const calendarInvited = calendarWorkshopId
      ? await notificationRepository.listCalendarInvitedUserIds(
          database,
          calendarWorkshopId,
          recipientIds,
        )
      : new Set<string>();

    for (let start = 0; start < intents.length; start += CHUNK_SIZE) {
      const chunk = intents.slice(start, start + CHUNK_SIZE);
      const chunkResult = await database
        .transaction()
        .execute(async (transaction) => {
          let chunkCreated = 0;
          let chunkSkipped = 0;

          for (const intent of chunk) {
            const recipient = recipientRecords.get(intent.recipientUserId);
            if (!recipient) {
              chunkSkipped += 1;
              continue;
            }
            // A deactivated account cannot sign in to change its settings,
            // so it gets nothing but its deactivation notice.
            if (
              recipient.isDeleted &&
              intent.type !== "auth.account_deactivated"
            ) {
              chunkSkipped += 1;
              continue;
            }

            const channels: NotificationChannel[] = [...intent.channels];
            if (
              intent.push !== false &&
              isPushedType(intent.type) &&
              phoneUsers.has(intent.recipientUserId) &&
              !channels.includes("push")
            ) {
              channels.push("push");
            }

            const enabledChannels: NotificationChannel[] = [];
            for (const channel of channels) {
              let enabled: boolean | undefined = intent.mandatory
                ? true
                : await notificationRepository.getPreference(
                    transaction,
                    intent.recipientUserId,
                    intent.type,
                    channel,
                  );
              // An opt-out saved under the name the settings page used
              // before it shared the server's type list still applies.
              const legacyType = LEGACY_NOTIFICATION_TYPE_ALIASES[intent.type];
              if (enabled === undefined && legacyType) {
                enabled = await notificationRepository.getPreference(
                  transaction,
                  intent.recipientUserId,
                  legacyType,
                  channel,
                );
              }
              enabled ??= true;
              if (enabled) enabledChannels.push(channel);
            }

            if (enabledChannels.length === 0) {
              chunkSkipped += 1;
              continue;
            }

            const rendered = renderNotificationTemplate(
              intent.templateKey,
              intent.templateData,
              intent.deepLink,
              emailBrand,
            );
            const notificationId =
              await notificationRepository.createNotification(transaction, {
                sourceEventId: event.id,
                recipientUserId: intent.recipientUserId,
                type: intent.type,
                category: intent.category,
                title: rendered.inApp.title,
                body: rendered.inApp.body,
                deepLink: intent.deepLink,
              });

            if (enabledChannels.includes("in_app")) {
              await notificationRepository.createDelivery(transaction, {
                notificationId,
                channel: "in_app",
                status: "sent",
                destination: null,
                payload: null,
                sentAt: new Date(),
              });
            }
            if (enabledChannels.includes("email")) {
              const lane = intent.lane ?? "transactional";
              // Optional notices carry a one-click unsubscribe link and the
              // headers mail clients read it from; mandatory ones do not.
              const unsubscribeUrl = intent.mandatory
                ? null
                : unsubscribeUrlFor(intent.recipientUserId, intent.type);
              const emailContent = withUnsubscribeFooter(
                rendered.email,
                unsubscribeUrl,
              );
              const headers: Record<string, string> = {
                ...(unsubscribeUrl ? unsubscribeHeaders(unsubscribeUrl) : {}),
                ...(lane === "bulk"
                  ? { Precedence: "bulk", "Auto-Submitted": "auto-generated" }
                  : {}),
              };
              const address = recipient.email?.trim().toLowerCase() ?? null;
              const suppressed =
                address !== null && suppressedEmails.has(address);
              await notificationRepository.createDelivery(transaction, {
                notificationId,
                channel: "email",
                lane,
                status: recipient.email && !suppressed ? "pending" : "skipped",
                destination: recipient.email,
                payload: {
                  subject: emailContent.subject,
                  text: emailContent.text,
                  html: emailContent.html,
                  // The calendar invitation goes to people who asked for
                  // them, and to everyone a host sends a meeting invite to;
                  // the rest have the Add to calendar link.
                  ...(intent.emailCalendar &&
                  (intent.emailCalendar.always ||
                    recipient.calendarInvites === true ||
                    calendarInvited.has(intent.recipientUserId))
                    ? {
                        calendar: {
                          kind: "workshop-invite",
                          workshopId: intent.emailCalendar.workshopId,
                          method: intent.emailCalendar.method,
                        },
                      }
                    : {}),
                  ...(Object.keys(headers).length > 0 ? { headers } : {}),
                  ...(intent.emailAttachments?.length
                    ? {
                        attachments: intent.emailAttachments.map(
                          (attachment) => ({ ...attachment }),
                        ),
                      }
                    : {}),
                } satisfies Json,
                sentAt: null,
              });
            }
            if (enabledChannels.includes("push")) {
              const push = notificationPushDelivery({
                notificationId,
                recipientUserId: intent.recipientUserId,
                type: intent.type,
                category: intent.category,
                title: rendered.inApp.title,
                body: rendered.inApp.body,
                deepLink: intent.deepLink,
                now: new Date(),
              });
              if (push) await insertPushDeliveries(transaction, [push]);
            }
            chunkCreated += 1;
            notifiedUserIds.add(intent.recipientUserId);
          }

          return { created: chunkCreated, skipped: chunkSkipped };
        });

      created += chunkResult.created;
      skipped += chunkResult.skipped;
    }

    // Fenced on the claim lease: if this worker lost the lease mid-way,
    // the new owner's reprocessing decides the event's fate instead.
    await outboxRepository.markProcessed(
      database,
      event.id,
      new Date(),
      // Claimed events always carry the lease the claim assigned.
      event.locked_until!,
    );
    return { created, skipped, notifiedUserIds: [...notifiedUserIds] };
  }

  /**
   * The effective quiet-hours state right now: the saved schedule, whether
   * external delivery is suppressed at this instant, the active window's
   * scheduled end, and the temporary override in force (if any).
   *
   * While a temporary override applies, suppression is off: `active` is
   * false and `windowEndsAt` is null, matching the claim gates (new
   * notifications created under the override are delivered individually).
   * The stored occurrence stays open so notifications held before the
   * override can still be digested at the window's original end.
   */
  async function getQuietHoursState(
    userId: string,
  ): Promise<NotificationQuietHoursState> {
    const now = new Date();
    const snapshot = await quietHoursRepository.findQuietHoursSnapshot(
      database,
      userId,
      now,
    );
    const { schedule } = snapshot;
    const activeOverride = snapshot.overrides[0];
    if (!schedule || !schedule.enabled) {
      return {
        schedule: schedule ? presentSchedule(schedule) : null,
        active: false,
        windowEndsAt: null,
        override: activeOverride ? presentOverride(activeOverride) : null,
      };
    }
    if (activeOverride) {
      return {
        schedule: presentSchedule(schedule),
        active: false,
        windowEndsAt: null,
        override: presentOverride(activeOverride),
      };
    }
    const window = await quietHoursRepository.currentWindowForSchedule(
      database,
      {
        timezone: schedule.timezone,
        startTime: schedule.start_time,
        endTime: schedule.end_time,
        now,
      },
    );
    return {
      schedule: presentSchedule(schedule),
      active: window !== undefined,
      windowEndsAt: window?.scheduled_end_at.toISOString() ?? null,
      override: null,
    };
  }

  function presentOverride(row: {
    kind: "today" | "duration";
    starts_at: Date;
    expires_at: Date;
    local_date: Date | null;
  }): NotificationQuietHoursState["override"] {
    return {
      kind: row.kind,
      startsAt: row.starts_at.toISOString(),
      expiresAt: row.expires_at.toISOString(),
      // Postgres `date` columns read back as local midnight in the server's
      // time zone; read the local fields so the day is never shifted by UTC.
      localDate: row.local_date
        ? `${row.local_date.getFullYear()}-${String(row.local_date.getMonth() + 1).padStart(2, "0")}-${String(row.local_date.getDate()).padStart(2, "0")}`
        : null,
    };
  }

  /**
   * One change to a person's quiet hours, one at a time. Their open tabs
   * hear of it, since each tab keeps its own chat sound quiet.
   */
  async function changeQuietHours<T>(
    userId: string,
    change: (transaction: Transaction<Database>) => Promise<T>,
  ): Promise<T> {
    const result = await database.transaction().execute(async (transaction) => {
      await quietHoursRepository.lockUserQuietHours(transaction, userId);
      return await change(transaction);
    });
    signalChanged(userId);
    return result;
  }

  /**
   * Creates or updates the one-per-user schedule. Editing the timezone, start
   * or end while a window is open recomputes that window's absolute instants
   * from its own local start day, so it is never double-counted and a shorter
   * schedule ends the window (and digests it) immediately.
   *
   * Equal start and end times are an empty interval: the schedule is saved
   * (so the API can report it) but no window is open, and an open occurrence
   * is finalized. The same rule applies whether or not an occurrence exists.
   */
  async function upsertQuietHoursSchedule(
    userId: string,
    input: UpsertNotificationQuietHours,
  ): Promise<NotificationQuietHoursState> {
    const resolved = await resolveTimeZone(database, input.timezone);
    const emptyInterval = input.startTime === input.endTime;
    // A real quiet window is at least 10 minutes. An empty interval (equal
    // start and end, the "no window" state) is still saved, so the API can
    // report it, but a short-but-nonempty window is refused: it would
    // suppress notifications for a blip the learner cannot read.
    if (!emptyInterval) {
      // Minutes since midnight for an `HH:mm` time (the contract guarantees
      // the shape, so the split always yields two numeric parts).
      const toMinutes = (time: string) => {
        const [hoursText, minutesText] = time.split(":");
        return Number(hoursText) * 60 + Number(minutesText);
      };
      const start = toMinutes(input.startTime);
      const end = toMinutes(input.endTime);
      const length = (((end - start) % (24 * 60)) + 24 * 60) % (24 * 60);
      if (length < 10) {
        throw new AppError(
          400,
          "INVALID_NOTIFICATION_QUIET_HOURS_DURATION",
          "The quiet-hours window must be at least 10 minutes long, or the start and end times must be equal to turn it off.",
        );
      }
    }
    return await changeQuietHours(userId, async (transaction) => {
      // Read the effective time only after the user lock is held, so a
      // concurrent override created while waiting can never have starts_at
      // after our cancellation's ended_at.
      const now = new Date();
      const schedule = await quietHoursRepository.upsertSchedule(transaction, {
        userId,
        timezone: resolved,
        startTime: input.startTime,
        endTime: input.endTime,
        enabled: input.enabled,
        now,
      });
      // Disabling the schedule also clears any temporary override in the
      // same transaction, so the saved schedule and its override can never
      // disagree after a partial failure.
      if (input.enabled === false) {
        await quietHoursRepository.cancelActiveOverrides(
          transaction,
          userId,
          now,
        );
      }
      const current =
        schedule.enabled && !emptyInterval
          ? await quietHoursRepository.currentWindowForSchedule(transaction, {
              timezone: schedule.timezone,
              startTime: schedule.start_time,
              endTime: schedule.end_time,
              now,
            })
          : undefined;
      const open = await quietHoursRepository.findOpenOccurrence(
        transaction,
        userId,
      );
      let keptOpen = false;
      if (open) {
        if (open.scheduled_end_at.getTime() <= now.getTime()) {
          // The stored occurrence has already ended: finalize it with its own
          // cutoff so yesterday's held originals digest independently, then
          // open the current window as a fresh occurrence instead of
          // retiming the old one and dragging its originals into tonight.
          await finalizeOccurrence(transaction, open, {
            endedAt: open.scheduled_end_at,
            now,
          });
        } else if (current) {
          // The edit is still in force: move the retained occurrence to the
          // exact window the API reports (same row, so held originals stay
          // attached), even when the new window started on another day.
          await quietHoursRepository.updateOccurrenceWindow(transaction, {
            occurrenceId: open.id,
            localDate: current.local_date,
            scheduledStartAt: current.scheduled_start_at,
            scheduledEndAt: current.scheduled_end_at,
            now,
          });
          keptOpen = true;
        } else {
          // The edit turned suppression off (disabled, equal times, or a
          // window that does not cover now): finalize the old occurrence.
          await finalizeOccurrence(transaction, open, {
            endedAt: now,
            now,
          });
        }
      }
      // Saving an in-force schedule must start holding deliveries before the
      // response says active, even if a worker's opener scan ran earlier.
      if (!keptOpen && current) {
        await quietHoursRepository.openOccurrence(transaction, {
          userId,
          localDate: current.local_date,
          scheduledStartAt: current.scheduled_start_at,
          scheduledEndAt: current.scheduled_end_at,
          now,
        });
      }
      return await presentStateInTransaction(transaction, userId, now);
    });
  }

  async function resolveTimeZone(
    database: DatabaseExecutor,
    timeZone: string,
  ): Promise<string> {
    const canonical = canonicalTimeZone(timeZone) ?? timeZone;
    const candidates =
      canonical === timeZone ? [timeZone] : [timeZone, canonical];
    const supported = await quietHoursRepository.supportedTimeZones(
      database,
      candidates,
    );
    const resolved = candidates.find((candidate) =>
      supported.includes(candidate),
    );
    if (!resolved) {
      throw new AppError(
        400,
        "INVALID_NOTIFICATION_QUIET_HOURS_TIMEZONE",
        "That time zone is not supported. Choose a region-based zone such as Asia/Kolkata.",
      );
    }
    return resolved;
  }

  async function disableQuietHours(
    userId: string,
  ): Promise<NotificationQuietHoursState> {
    return await changeQuietHours(userId, async (transaction) => {
      const now = new Date();
      const open = await quietHoursRepository.findOpenOccurrences(
        transaction,
        userId,
      );
      for (const occurrence of open) {
        // Finalize every open window up to now: held originals are skipped
        // and the digest (if any) is built, then the schedule is turned off.
        await finalizeOccurrence(transaction, occurrence, {
          endedAt: now,
          now,
        });
      }
      await quietHoursRepository.disableSchedule(transaction, userId, now);
      // One server operation turns the schedule off and clears any override,
      // so the client never needs a separate override-removal request.
      await quietHoursRepository.cancelActiveOverrides(
        transaction,
        userId,
        now,
      );
      return await presentStateInTransaction(transaction, userId, now);
    });
  }

  /**
   * Applies a temporary override: skip today's window entirely (even one that
   * started yesterday) or skip quiet hours for a preset length. Extending an
   * active timed override never shrinks it; a fresh one replaces nothing.
   */
  async function setQuietHoursOverride(
    userId: string,
    input: NotificationQuietHoursOverride,
  ): Promise<NotificationQuietHoursState> {
    return await changeQuietHours(userId, async (transaction) => {
      const now = new Date();
      const schedule = await quietHoursRepository.findSchedule(
        transaction,
        userId,
      );
      if (!schedule || !schedule.enabled) {
        throw new AppError(
          409,
          "QUIET_HOURS_DISABLED",
          "Quiet hours are not set up, so there is nothing to skip.",
        );
      }
      if (input.kind === "today") {
        const coverage = await quietHoursRepository.todayOverrideCoverage(
          transaction,
          {
            timezone: schedule.timezone,
            startTime: schedule.start_time,
            endTime: schedule.end_time,
            now,
          },
        );
        const current = await quietHoursRepository.currentWindowForSchedule(
          transaction,
          {
            timezone: schedule.timezone,
            startTime: schedule.start_time,
            endTime: schedule.end_time,
            now,
          },
        );
        // After midnight in an overnight window, "today" is the night under
        // way: skip only that one, so tonight's still starts.
        const lastNight =
          current && current.local_date !== coverage.localDate
            ? current
            : undefined;
        // Otherwise cover the whole of today: through the end of today's
        // window (which for an overnight schedule ends tomorrow) or next
        // local midnight, whichever is later.
        const expiresAt =
          lastNight?.scheduled_end_at ??
          (coverage.windowEnd &&
          coverage.windowEnd.getTime() > coverage.nextMidnight.getTime()
            ? coverage.windowEnd
            : coverage.nextMidnight);
        await quietHoursRepository.insertTodayOverride(transaction, {
          userId,
          localDate: lastNight?.local_date ?? coverage.localDate,
          startsAt: now,
          expiresAt,
          now,
        });
      } else {
        const durationMinutes = input.durationMinutes;
        if (
          !(
            NOTIFICATION_QUIET_HOURS_DURATION_MINUTES as readonly number[]
          ).includes(durationMinutes)
        ) {
          throw new AppError(
            400,
            "INVALID_NOTIFICATION_QUIET_HOURS_OVERRIDE",
            "durationMinutes must be one of 30, 60, 120 or 240.",
          );
        }
        // Extending an active timed override adds the chosen length to its
        // current expiry, so the countdown grows instead of restarting; a
        // fresh override starts from now.
        const active = await quietHoursRepository.findActiveOverrides(
          transaction,
          userId,
          now,
        );
        const activeDuration = active.find(
          (override) => override.kind === "duration",
        );
        const base = activeDuration ? activeDuration.expires_at : now;
        const expiresAt = new Date(base.getTime() + durationMinutes * 60_000);
        await quietHoursRepository.upsertDurationOverride(transaction, {
          userId,
          startsAt: activeDuration ? activeDuration.starts_at : now,
          expiresAt,
          now,
        });
      }
      return await presentStateInTransaction(transaction, userId, now);
    });
  }

  /** Removes the temporary override in force; quiet hours resume immediately. */
  async function removeQuietHoursOverride(
    userId: string,
  ): Promise<NotificationQuietHoursState> {
    return await changeQuietHours(userId, async (transaction) => {
      const now = new Date();
      // Cancel live coverage without erasing the elapsed interval: claims
      // and the finalizer still recognize notifications that arrived during
      // the override, while new ones are held again.
      await quietHoursRepository.cancelActiveOverrides(
        transaction,
        userId,
        now,
      );
      return await presentStateInTransaction(transaction, userId, now);
    });
  }

  /**
   * The effective state, read back inside the same transaction that made a
   * change, so the response never lags behind the write. Like
   * `getQuietHoursState`, an override in force reports suppression as off.
   */
  async function presentStateInTransaction(
    transaction: DatabaseExecutor,
    userId: string,
    now: Date,
  ): Promise<NotificationQuietHoursState> {
    const snapshot = await quietHoursRepository.findQuietHoursSnapshot(
      transaction,
      userId,
      now,
    );
    const { schedule } = snapshot;
    const activeOverride = snapshot.overrides[0];
    if (!schedule || !schedule.enabled) {
      return {
        schedule: schedule ? presentSchedule(schedule) : null,
        active: false,
        windowEndsAt: null,
        override: activeOverride ? presentOverride(activeOverride) : null,
      };
    }
    if (activeOverride) {
      return {
        schedule: presentSchedule(schedule),
        active: false,
        windowEndsAt: null,
        override: presentOverride(activeOverride),
      };
    }
    const window = await quietHoursRepository.currentWindowForSchedule(
      transaction,
      {
        timezone: schedule.timezone,
        startTime: schedule.start_time,
        endTime: schedule.end_time,
        now,
      },
    );
    return {
      schedule: presentSchedule(schedule),
      active: window !== undefined,
      windowEndsAt: window?.scheduled_end_at.toISOString() ?? null,
      override: null,
    };
  }

  /**
   * Rechecks one learner's live schedule under the per-user lock and opens
   * its in-force window when one exists. The effective time is sampled after
   * the lock is held, so a window that just ended is rejected.
   */
  async function openCurrentWindowForUser(
    transaction: DatabaseExecutor,
    userId: string,
  ): Promise<boolean> {
    await quietHoursRepository.lockUserQuietHours(transaction, userId);
    const effectiveNow = new Date();
    const schedule = await quietHoursRepository.findSchedule(
      transaction,
      userId,
    );
    if (!schedule || !schedule.enabled) return false;
    const current = await quietHoursRepository.resolveWindowBounds(
      transaction,
      {
        timezone: schedule.timezone,
        startTime: schedule.start_time,
        endTime: schedule.end_time,
        now: effectiveNow,
      },
    );
    if (
      !current ||
      current.scheduled_end_at.getTime() <= current.scheduled_start_at.getTime()
    ) {
      return false;
    }
    const { created } = await quietHoursRepository.openOccurrence(transaction, {
      userId,
      localDate: current.local_date,
      scheduledStartAt: current.scheduled_start_at,
      scheduledEndAt: current.scheduled_end_at,
      now: effectiveNow,
    });
    return created;
  }

  /**
   * Ends one locked open window and writes its digests, held-original skips,
   * and digest deliveries in the same transaction. Safe to crash or retry:
   * the occurrence's digested transition decides the winner and every insert
   * is idempotent.
   */
  async function finalizeOccurrence(
    transaction: DatabaseExecutor,
    occurrence: NotificationQuietHoursOccurrenceRow,
    input: { endedAt: Date; now: Date },
  ): Promise<{ emailDigestCreated: boolean; pushDigestCreated: boolean }> {
    const finished = await quietHoursRepository.markOccurrenceDigested(
      transaction,
      { occurrenceId: occurrence.id, endedAt: input.endedAt, now: input.now },
    );
    if (!finished) {
      return { emailDigestCreated: false, pushDigestCreated: false };
    }

    const userId = occurrence.user_id;
    const preferenceEnabled = await loadPreferenceChecker(transaction, userId);
    let emailDigestCreated = false;
    let pushDigestCreated = false;

    const heldEmail = await collectHeldDigestItems(transaction, {
      userId,
      effectiveStart: occurrence.scheduled_start_at,
      effectiveEnd: occurrence.scheduled_end_at,
      now: input.now,
      channel: "email",
      preferenceEnabled,
    });
    let emailSkipIds = [...heldEmail.skipDeliveryIds];
    let emailSkipDigestId: string | undefined;
    if (heldEmail.items.length > 0) {
      const destinations = heldEmail.itemDestinations.map((value) =>
        (value ?? "").trim(),
      );
      const destination = destinations[0] ?? "";
      const singleDestination =
        destination.length > 0 &&
        destinations.every(
          (value) => value.toLowerCase() === destination.toLowerCase(),
        );
      if (singleDestination) {
        const suppressed = await listSuppressedEmails(transaction, [
          destination,
        ]);
        if (!suppressed.has(destination.toLowerCase())) {
          const brand = await loadEmailBrand(transaction);
          const content = buildNotificationDigestEmail(heldEmail.items, brand, {
            userId,
            now: input.now,
          });
          const payload: Json = {
            subject: content.subject,
            text: content.text,
            html: content.html,
            ...(content.headers ? { headers: content.headers } : {}),
          };
          const result = await quietHoursRepository.insertDigest(transaction, {
            occurrenceId: occurrence.id,
            channel: "email",
            notificationCount: heldEmail.items.length,
            payload,
            lane: heldEmail.lane,
            destination,
          });
          emailDigestCreated = result.created;
          emailSkipDigestId = result.digest.id;
          await quietHoursRepository.insertDigestEmailDelivery(transaction, {
            digestId: result.digest.id,
            destination: result.digest.destination ?? destination,
            payload: result.created ? payload : result.digest.payload,
            // A digest made only of bulk-lane mail stays on the bulk lane so
            // the operator's per-cycle cap and lane pause still govern it.
            lane: heldEmail.lane,
          });
        }
      } else {
        // Items queued to different stored addresses cannot be consolidated
        // into one safe destination: leave them on their own delivery paths
        // so they go to the address each original was queued for.
        const eligible = new Set(heldEmail.itemDeliveryIds);
        emailSkipIds = emailSkipIds.filter((id) => !eligible.has(id));
      }
    }
    await quietHoursRepository.skipHeldEmailDeliveries(transaction, {
      deliveryIds: emailSkipIds,
      now: input.now,
      reason: HELD_DELIVERY_SKIP_REASON,
      ...(emailSkipDigestId
        ? {
            digestId: emailSkipDigestId,
            consolidatedDeliveryIds: heldEmail.itemDeliveryIds,
          }
        : {}),
    });

    if (pushEnabled) {
      const hasDevice = await quietHoursRepository.hasEligiblePushDevice(
        transaction,
        userId,
      );
      if (hasDevice) {
        const heldPush = await collectHeldDigestItems(transaction, {
          userId,
          effectiveStart: occurrence.scheduled_start_at,
          effectiveEnd: occurrence.scheduled_end_at,
          now: input.now,
          channel: "push",
          preferenceEnabled,
        });
        let pushSkipDigestId: string | undefined;
        if (heldPush.items.length > 0) {
          const digestId = crypto.randomUUID();
          const delivery = buildNotificationDigestPush({
            digestId,
            userId,
            items: heldPush.items,
            now: input.now,
          });
          const result = await quietHoursRepository.insertDigest(transaction, {
            id: digestId,
            occurrenceId: occurrence.id,
            channel: "push",
            notificationCount: heldPush.items.length,
            payload: delivery.payload,
          });
          pushDigestCreated = result.created;
          pushSkipDigestId = result.digest.id;
          await quietHoursRepository.insertDigestPushDelivery(transaction, {
            userId,
            digestId: result.digest.id,
            dedupeKey: result.created
              ? delivery.dedupeKey
              : `notification-digest:${result.digest.id}`,
            payload: result.created ? delivery.payload : result.digest.payload,
            expiresAt: result.created
              ? delivery.expiresAt
              : new Date(
                  result.digest.created_at.getTime() +
                    NOTIFICATION_DIGEST_PUSH_TTL_SECONDS * 1000,
                ),
          });
        }
        // Only this finalizer handled the push channel; skip exactly the
        // deliveries it collected, then release any deferred originals.
        await quietHoursRepository.skipHeldPushDeliveries(transaction, {
          deliveryIds: heldPush.skipDeliveryIds,
          now: input.now,
          reason: HELD_DELIVERY_SKIP_REASON,
          ...(pushSkipDigestId
            ? {
                digestId: pushSkipDigestId,
                consolidatedDeliveryIds: heldPush.itemDeliveryIds,
              }
            : {}),
        });
      }
    }

    await quietHoursRepository.releaseDeferredHeldDeliveries(transaction, {
      userId,
      now: input.now,
    });

    return { emailDigestCreated, pushDigestCreated };
  }

  /** Recreates missing deliveries for durable digest rows from recent runs. */
  async function recoverMissingDigestDeliveries(
    now: Date,
    limit: number,
  ): Promise<number> {
    return await database.transaction().execute(async (transaction) => {
      const locked = await quietHoursRepository.tryLockQuietHoursFinalizer(
        transaction,
        QUIET_HOURS_FINALIZER_LOCK_KEY,
      );
      if (!locked) return 0;
      const since = new Date(now.getTime() - DIGEST_RECOVERY_LOOKBACK_MS);
      let recovered = 0;

      const missingEmail =
        await quietHoursRepository.listRecentEmailDigestsMissingDelivery(
          transaction,
          { since, limit },
        );
      if (missingEmail.length > 0) {
        const candidates = missingEmail
          .map((row) => ({
            row,
            destination: (row.destination ?? "").trim(),
          }))
          .filter((entry) => entry.destination.length > 0);
        if (candidates.length > 0) {
          const suppressed = await listSuppressedEmails(
            transaction,
            candidates.map((entry) => entry.destination),
          );
          for (const { row, destination } of candidates) {
            if (suppressed.has(destination.toLowerCase())) continue;
            const inserted =
              await quietHoursRepository.insertDigestEmailDelivery(
                transaction,
                {
                  digestId: row.id,
                  destination,
                  payload: row.payload,
                  lane: row.lane ?? "transactional",
                },
              );
            if (inserted) recovered += 1;
          }
        }
      }

      if (pushEnabled) {
        const missingPush =
          await quietHoursRepository.listRecentPushDigestsMissingDelivery(
            transaction,
            { since, limit },
          );
        for (const row of missingPush) {
          const inserted = await quietHoursRepository.insertDigestPushDelivery(
            transaction,
            {
              userId: row.user_id,
              digestId: row.id,
              dedupeKey: `notification-digest:${row.id}`,
              payload: row.payload,
              expiresAt: new Date(
                row.created_at.getTime() +
                  NOTIFICATION_DIGEST_PUSH_TTL_SECONDS * 1000,
              ),
            },
          );
          if (inserted) recovered += 1;
        }
      }
      return recovered;
    });
  }

  /**
   * The worker pass, run before email/push claims every cycle:
   *
   * 1. Open windows now in force (idempotent per user + local day).
   * 2. Finalize windows whose scheduled end passed (digest + held skips).
   * 3. Clean up long-expired override rows.
   * 4. Recreate missing digest deliveries.
   */
  async function processQuietHours(
    input: { limit?: number } = {},
  ): Promise<NotificationQuietHoursProcessingResult> {
    const now = new Date();
    const limit = Math.max(1, Math.min(Math.floor(input.limit ?? 50), 500));
    const result: NotificationQuietHoursProcessingResult = {
      opened: 0,
      finalized: 0,
      emailDigests: 0,
      pushDigests: 0,
      recovered: 0,
      overridesExpired: 0,
      openingIncomplete: false,
      openingIncompleteUserIds: [],
    };
    const incompleteUserIds = new Set<string>();

    // Open every in-force window before the email and push claims run, not
    // just the first batch: the claims only hold originals covered by an open
    // occurrence, so an account left beyond the batch could otherwise send.
    let afterUserId: string | undefined;
    for (;;) {
      const windows = await quietHoursRepository.listWindowsToOpen(database, {
        now,
        limit,
        ...(afterUserId !== undefined ? { afterUserId } : {}),
      });
      if (windows.length === 0) break;
      for (const window of windows) {
        try {
          // Serialize with quiet-hours edits and revalidate under the per-user
          // lock before publishing the hold; the effective time is sampled
          // after the lock, so an expired window is never opened.
          const created = await database
            .transaction()
            .execute((transaction) =>
              openCurrentWindowForUser(transaction, window.user_id),
            );
          if (created) result.opened += 1;
        } catch (error) {
          // One invalid occurrence (an account whose zone or window the edit
          // made unresolvable) must not stop the rest of quiet-hours work or
          // the email/push claims that follow. Claims hold this account's
          // enabled schedule fail-closed while the rest proceed.
          incompleteUserIds.add(window.user_id);
          logWarningForQuietHours(error, window.user_id);
        }
      }
      // Advance past the whole batch by user_id (ordered), so an account that
      // failed to open is retried on the next cycle instead of stalling the
      // scan on the same batch forever.
      afterUserId = windows[windows.length - 1]!.user_id;
      if (windows.length < limit) break;
    }

    // Clean up overrides that expired beyond the retention window.
    const olderThan = new Date(now.getTime() - OVERRIDE_RETENTION_MS);
    result.overridesExpired = await quietHoursRepository.deleteExpiredOverrides(
      database,
      {
        olderThan,
        now,
      },
    );

    for (
      let attempts = 0, processed = 0;
      processed < limit && attempts < limit;
      attempts += 1
    ) {
      const outcome = await database
        .transaction()
        .execute(async (transaction) => {
          const locked = await quietHoursRepository.tryLockQuietHoursFinalizer(
            transaction,
            QUIET_HOURS_FINALIZER_LOCK_KEY,
          );
          if (!locked) return { kind: "busy" as const };
          // Read the due occurrence without locking it first, so its account
          // lock can be acquired before the occurrence row lock. Schedule
          // edits use the same account-then-occurrence lock order.
          const candidate = await quietHoursRepository.findDueOccurrence(
            transaction,
            { now },
          );
          if (!candidate) return { kind: "idle" as const };
          await quietHoursRepository.lockUserQuietHours(
            transaction,
            candidate.user_id,
          );
          const due = await quietHoursRepository.claimDueOccurrences(
            transaction,
            { now, limit: 1, userId: candidate.user_id },
          );
          const occurrence = due[0];
          if (!occurrence) return { kind: "retry" as const };
          const finalized = await finalizeOccurrence(transaction, occurrence, {
            endedAt: occurrence.scheduled_end_at,
            now,
          });
          // Reopen in the same transaction, after finalization frees the
          // one-open slot, so no worker can claim originals in a gap between
          // closing the overdue occurrence and opening the current window.
          // The savepoint keeps an account-local reopening failure from
          // rolling back the finalized digest and skips, while keeping the
          // reopening itself atomic.
          let reopened = false;
          let reopenFailed = false;
          let reopenError: unknown;
          await sql`savepoint quiet_hours_reopen`.execute(transaction);
          try {
            reopened = await openCurrentWindowForUser(
              transaction,
              occurrence.user_id,
            );
            await sql`release savepoint quiet_hours_reopen`.execute(
              transaction,
            );
          } catch (error) {
            await sql`rollback to savepoint quiet_hours_reopen`.execute(
              transaction,
            );
            reopenFailed = true;
            reopenError = error;
          }
          return {
            kind: "finalized" as const,
            outcome: finalized,
            reopened,
            userId: occurrence.user_id,
            reopenFailed,
            reopenError,
          };
        });
      if (outcome.kind === "retry") continue;
      if (outcome.kind !== "finalized") break;
      processed += 1;
      result.finalized += 1;
      if (outcome.outcome.emailDigestCreated) result.emailDigests += 1;
      if (outcome.outcome.pushDigestCreated) result.pushDigests += 1;
      if (outcome.reopened) result.opened += 1;
      if (outcome.reopenFailed) {
        incompleteUserIds.add(outcome.userId);
        logWarningForQuietHours(outcome.reopenError, outcome.userId);
      }
    }

    // The finalizer is bounded, so an overdue occurrence can remain open for
    // accounts whose current window is in force. Fail closed only for those
    // accounts instead of letting current-window originals send before the
    // next pass establishes coverage. Outside a window, the occurrence gates
    // still hold yesterday's originals by their own bounds.
    const remainingDueUserIds =
      await quietHoursRepository.listDueOccurrenceUserIds(database, { now });
    for (const userId of remainingDueUserIds) incompleteUserIds.add(userId);
    if (incompleteUserIds.size > 0) {
      result.openingIncomplete = true;
      result.openingIncompleteUserIds = [...incompleteUserIds].sort();
    }

    result.recovered = await recoverMissingDigestDeliveries(now, limit);
    return result;
  }

  /**
   * Chat pushes whose quiet hours are over: each chat rings once, for its
   * newest message still unread, instead of once per message.
   */
  async function releaseHeldChats(chat: ChatPushSource): Promise<void> {
    const held = await quietHoursRepository.listChatsHeldPastQuietHours(
      database,
      200,
    );
    if (held.length === 0) return;
    const optedOut = await notificationRepository.listUsersWithPreferenceOff(
      database,
      [...new Set(held.map((row) => row.user_id))],
      CHAT_MESSAGE_PUSH_TYPE,
      "push",
    );
    for (const row of held) {
      try {
        const now = new Date();
        const picked = optedOut.has(row.user_id)
          ? null
          : await chat.pickHeldPush({
              userId: row.user_id,
              roomId: row.room_id,
              pushes: row.pushes,
            });
        const [delivery] = picked
          ? chatPushDeliveries(picked.message, new Set([row.user_id]), now)
          : [];
        await database.transaction().execute(async (transaction) => {
          await quietHoursRepository.lockUserQuietHours(
            transaction,
            row.user_id,
          );
          await quietHoursRepository.settleHeldChat(transaction, {
            userId: row.user_id,
            deliveryIds: row.pushes.map((push) => push.deliveryId),
            send:
              picked && delivery
                ? { deliveryId: picked.deliveryId, payload: delivery.payload }
                : null,
            now,
            reason: HELD_DELIVERY_SKIP_REASON,
          });
        });
      } catch (error) {
        logWarningForQuietHours(error, row.user_id);
      }
    }
  }

  async function processChatMessageEvent(
    event: ClaimedOutboxEvent,
    message: ChatMessagePush | null,
  ) {
    let queued = 0;
    if (pushEnabled && message && message.recipients.length > 0) {
      const userIds = message.recipients.map((recipient) => recipient.userId);
      const [phoneUsers, optedOut] = await Promise.all([
        listUsersWithPushDevices(database, userIds, {
          includeWeb: webPushEnabled,
        }),
        notificationRepository.listUsersWithPreferenceOff(
          database,
          userIds,
          CHAT_MESSAGE_PUSH_TYPE,
          "push",
        ),
      ]);
      const wanted = new Set(
        userIds.filter((id) => phoneUsers.has(id) && !optedOut.has(id)),
      );
      const deliveries = chatPushDeliveries(message, wanted, new Date());
      await insertPushDeliveries(database, deliveries);
      queued = deliveries.length;
    }
    await outboxRepository.markProcessed(
      database,
      event.id,
      new Date(),
      event.locked_until!,
    );
    return { queued };
  }

  return {
    list,
    getSummary,
    markRead,
    markUnread,
    markAllRead,
    archive,
    getPreferences,
    updatePreferences,
    getQuietHoursState,
    upsertQuietHoursSchedule,
    disableQuietHours,
    setQuietHoursOverride,
    removeQuietHoursOverride,
    processQuietHours,
    releaseHeldChats,
    unsubscribeByToken,
    processClaimedEvent,
    processChatMessageEvent,
    signalUsersChanged,
  };
}
