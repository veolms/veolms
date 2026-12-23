import type {
  Notification,
  NotificationListQuery,
  NotificationListResponse,
  NotificationPreference,
  NotificationReadState,
  NotificationSummary,
  OptionalNotificationGroup,
  UpdateNotificationPreferences,
} from "@veolms/contracts";
import {
  isKnownNotificationPreferenceType,
  LEGACY_NOTIFICATION_TYPE_ALIASES,
  OPTIONAL_NOTIFICATION_GROUP_LABELS,
  OPTIONAL_NOTIFICATION_GROUPS,
} from "@veolms/contracts";
import type { Database, Json } from "@veolms/database";
import type { Kysely } from "kysely";

import type { ClaimedOutboxEvent } from "../../events/outbox.repository.ts";
import * as outboxRepository from "../../events/outbox.repository.ts";
import { AppError } from "../../lib/errors.ts";
import { encodeNotificationSignal } from "./notification-signal.ts";
import * as notificationRepository from "./notifications.repository.ts";
import { clampText } from "../../lib/text.ts";
import {
  NOTIFICATION_BODY_MAX,
  NOTIFICATION_TITLE_MAX,
  renderNotificationTemplate,
  type NotificationEmailBrand,
} from "./notifications.templates.ts";

/**
 * The academy's name and logo for the emails (cached by the brand service).
 * Loaded lazily: the brand service reaches into the auth module, which this
 * module must not import at load time. Without it the emails use the
 * configured name.
 */
async function loadEmailBrand(
  database: Kysely<Database>,
): Promise<NotificationEmailBrand | undefined> {
  try {
    const { createAcademyBrandService } =
      await import("../academy/academy-brand.service.ts");
    return await createAcademyBrandService({ database }).getBrand();
  } catch {
    return undefined;
  }
}
import type {
  ChatMessagePush,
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
  markAllRead(userId: string): Promise<{ updatedCount: number }>;
  archive(userId: string, notificationId: string): Promise<{ archived: true }>;
  getPreferences(
    userId: string,
  ): Promise<{ preferences: NotificationPreference[] }>;
  updatePreferences(
    userId: string,
    input: UpdateNotificationPreferences,
  ): Promise<{ preferences: NotificationPreference[] }>;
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
}: {
  database: Kysely<Database>;
  /** Queue phone pushes (PUSH_ENABLED and at least one app set up). */
  pushEnabled?: boolean;
  /** Browsers also get chat message pushes (web push is set up). */
  webPushEnabled?: boolean;
}): NotificationService {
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

  async function markAllRead(userId: string) {
    const updatedCount = await notificationRepository.markAllRead(
      database,
      userId,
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
            // so it gets only what is mandatory (its deactivation notice) —
            // not reminders, replies or course announcements.
            if (recipient.isDeleted && !intent.mandatory) {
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
                    recipient.calendarInvites === true)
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
    unsubscribeByToken,
    processClaimedEvent,
    processChatMessageEvent,
    signalUsersChanged,
  };
}
