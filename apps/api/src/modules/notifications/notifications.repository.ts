import crypto from "node:crypto";

import type {
  Database,
  DatabaseExecutor,
  Json,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationDeliveryLane,
  NotificationDeliveryTable,
} from "@veolms/database";
import { QUIET_HOURS_URGENT_TYPES } from "@veolms/contracts";
import { sql, type Kysely, type Selectable } from "kysely";
import { exactCursorTimestamp } from "../../lib/keyset.ts";
import { escapeLikePattern } from "../../lib/like-pattern.ts";
import { fuzzyMatchesAny } from "../../lib/fuzzy-search.ts";
import {
  CODING_SIGNAL_CHANNEL,
  LEARNING_SIGNAL_CHANNEL,
  NOTIFICATION_SIGNAL_CHANNEL,
} from "./notification-signal.ts";

export interface NotificationCursor {
  createdAt: Date;
  id: string;
}

export interface FindNotificationsInput {
  userId: string;
  type?: string;
  category?: NotificationCategory;
  unread?: boolean;
  search?: string;
  /** A course slug: only notifications linking to that course. */
  course?: string;
  cursor?: NotificationCursor;
  limit: number;
}

export async function findNotifications(
  database: DatabaseExecutor,
  input: FindNotificationsInput,
) {
  let query = database
    .selectFrom("notifications")
    .innerJoin("notification_deliveries as in_app", (join) =>
      join
        .onRef("in_app.notification_id", "=", "notifications.id")
        .on("in_app.channel", "=", "in_app")
        .on("in_app.status", "=", "sent"),
    )
    // The course or workshop the link points at, for its picture.
    .leftJoin("courses as linked_course", (join) =>
      join.on(
        sql<boolean>`linked_course.slug = substring(notifications.deep_link from '^/(?:learn|courses)/([^/?#]+)')`,
      ),
    )
    .leftJoin("workshops as linked_workshop", (join) =>
      join.on(
        sql<boolean>`linked_workshop.slug = substring(notifications.deep_link from '^/workshops/([^/?#]+)')`,
      ),
    )
    .select([
      "notifications.id",
      "notifications.type",
      "notifications.category",
      "notifications.title",
      "notifications.body",
      "notifications.deep_link",
      "notifications.read_at",
      "notifications.created_at",
      sql<
        string | null
      >`coalesce(linked_course.thumbnail_url, linked_workshop.cover_url)`.as(
        "thumbnail_url",
      ),
      "linked_course.thumbnail_media_id as thumbnail_media_id",
    ])
    .where("notifications.recipient_user_id", "=", input.userId)
    .where("notifications.archived_at", "is", null);

  if (input.type) {
    query = query.where("notifications.type", "=", input.type);
  }
  if (input.category) {
    query = query.where("notifications.category", "=", input.category);
  }
  if (input.unread === true) {
    query = query.where("notifications.read_at", "is", null);
  } else if (input.unread === false) {
    query = query.where("notifications.read_at", "is not", null);
  }
  if (input.course) {
    // The same link-to-course match the thumbnail join uses.
    query = query.where(
      sql<string>`substring(notifications.deep_link from '^/(?:learn|courses)/([^/?#]+)')`,
      "=",
      input.course,
    );
  }
  if (input.search) {
    // "%", "_" and "\" in the search are matched as typed.
    const pattern = `%${escapeLikePattern(input.search)}%`;
    query = query.where((expression) =>
      expression.or([
        expression("notifications.title", "ilike", pattern),
        expression("notifications.body", "ilike", pattern),
        fuzzyMatchesAny(input.search!, [sql.ref("notifications.title")]),
      ]),
    );
  }
  if (input.cursor) {
    const createdAt = exactCursorTimestamp(
      ["notifications"],
      "created_at",
      input.cursor.id,
      input.cursor.createdAt,
    );
    query = query.where(
      sql<boolean>`(
        notifications.created_at < ${createdAt}
        or (
          notifications.created_at = ${createdAt}
          and notifications.id < ${input.cursor.id}::uuid
        )
      )`,
    );
  }

  return await query
    .orderBy("notifications.created_at", "desc")
    .orderBy("notifications.id", "desc")
    .limit(input.limit + 1)
    .execute();
}

export async function getSummary(database: DatabaseExecutor, userId: string) {
  return await database
    .selectFrom("notifications")
    .innerJoin("notification_deliveries as in_app", (join) =>
      join
        .onRef("in_app.notification_id", "=", "notifications.id")
        .on("in_app.channel", "=", "in_app")
        .on("in_app.status", "=", "sent"),
    )
    .select([
      sql<string>`count(*)`.as("total_count"),
      sql<string>`count(*) filter (where notifications.read_at is null)`.as(
        "unread_count",
      ),
      sql<string>`count(*) filter (where notifications.type = 'user.mentioned')`.as(
        "mention_count",
      ),
      sql<string>`count(*) filter (where notifications.category = 'learning')`.as(
        "learning_count",
      ),
      sql<string>`count(*) filter (
        where notifications.type in (
          'system.maintenance',
          'system.announcement',
          'system.important_message'
        )
      )`.as("announcement_count"),
    ])
    .where("notifications.recipient_user_id", "=", userId)
    .where("notifications.archived_at", "is", null)
    .executeTakeFirstOrThrow();
}

export async function markRead(
  database: DatabaseExecutor,
  userId: string,
  notificationId: string,
) {
  return await database
    .updateTable("notifications")
    .set({ read_at: new Date() })
    .where("id", "=", notificationId)
    .where("recipient_user_id", "=", userId)
    .where("archived_at", "is", null)
    .returning(["id", "read_at"])
    .executeTakeFirst();
}

export async function markUnread(
  database: DatabaseExecutor,
  userId: string,
  notificationId: string,
) {
  return await database
    .updateTable("notifications")
    .set({ read_at: null })
    .where("id", "=", notificationId)
    .where("recipient_user_id", "=", userId)
    .where("archived_at", "is", null)
    .returning(["id", "read_at"])
    .executeTakeFirst();
}

/** One thing was dealt with for all of these people: its notices are read. */
export async function markLinkRead(
  database: DatabaseExecutor,
  userIds: readonly string[],
  type: string,
  deepLink: string,
): Promise<void> {
  if (!userIds.length) return;
  await database
    .updateTable("notifications")
    .set({ read_at: new Date() })
    .where("recipient_user_id", "in", userIds)
    .where("type", "=", type)
    .where("deep_link", "=", deepLink)
    .where("read_at", "is", null)
    .execute();
}

export async function markAllRead(
  database: DatabaseExecutor,
  userId: string,
  upTo: Date,
): Promise<number> {
  const result = await database
    .updateTable("notifications")
    .set({ read_at: new Date() })
    .where("recipient_user_id", "=", userId)
    .where("read_at", "is", null)
    .where("created_at", "<=", upTo)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows);
}

export async function archive(
  database: DatabaseExecutor,
  userId: string,
  notificationId: string,
): Promise<boolean> {
  const result = await database
    .updateTable("notifications")
    .set({ archived_at: new Date() })
    .where("id", "=", notificationId)
    .where("recipient_user_id", "=", userId)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

export async function getPreferences(
  database: DatabaseExecutor,
  userId: string,
) {
  return await database
    .selectFrom("notification_preferences")
    .select(["notification_type", "channel", "enabled"])
    .where("user_id", "=", userId)
    .orderBy("notification_type", "asc")
    .orderBy("channel", "asc")
    .execute();
}

export async function getPreference(
  database: DatabaseExecutor,
  userId: string,
  notificationType: string,
  channel: NotificationChannel,
): Promise<boolean | undefined> {
  const row = await database
    .selectFrom("notification_preferences")
    .select("enabled")
    .where("user_id", "=", userId)
    .where("notification_type", "=", notificationType)
    .where("channel", "=", channel)
    .executeTakeFirst();
  return row?.enabled;
}

/** Of `userIds`, those who turned `notificationType` off on `channel`. */
export async function listUsersWithPreferenceOff(
  database: DatabaseExecutor,
  userIds: readonly string[],
  notificationType: string,
  channel: NotificationChannel,
): Promise<Set<string>> {
  const off = new Set<string>();
  for (let i = 0; i < userIds.length; i += 1000) {
    const rows = await database
      .selectFrom("notification_preferences")
      .select("user_id")
      .where("user_id", "in", userIds.slice(i, i + 1000))
      .where("notification_type", "=", notificationType)
      .where("channel", "=", channel)
      .where("enabled", "=", false)
      .execute();
    for (const row of rows) off.add(row.user_id);
  }
  return off;
}

/**
 * Saves a set of preferences in one statement. Each (type, channel) pair may
 * appear only once: Postgres rejects an upsert that touches a row twice.
 */
export async function upsertPreferences(
  database: DatabaseExecutor,
  userId: string,
  preferences: ReadonlyArray<{
    notificationType: string;
    channel: NotificationChannel;
    enabled: boolean;
  }>,
): Promise<void> {
  if (preferences.length === 0) return;

  await database
    .insertInto("notification_preferences")
    .values(
      preferences.map((preference) => ({
        user_id: userId,
        notification_type: preference.notificationType,
        channel: preference.channel,
        enabled: preference.enabled,
      })),
    )
    .onConflict((conflict) =>
      conflict
        .columns(["user_id", "notification_type", "channel"])
        .doUpdateSet((eb) => ({ enabled: eb.ref("excluded.enabled") })),
    )
    .execute();
}

export async function createNotification(
  database: DatabaseExecutor,
  input: {
    sourceEventId: string;
    recipientUserId: string;
    type: string;
    category: NotificationCategory;
    title: string;
    body: string;
    deepLink: string | null;
  },
): Promise<string> {
  const id = crypto.randomUUID();
  const inserted = await database
    .insertInto("notifications")
    .values({
      id,
      source_event_id: input.sourceEventId,
      recipient_user_id: input.recipientUserId,
      type: input.type,
      category: input.category,
      title: input.title,
      body: input.body,
      deep_link: input.deepLink,
      breaks_quiet_hours: QUIET_HOURS_URGENT_TYPES.includes(input.type),
      read_at: null,
      archived_at: null,
    })
    .onConflict((conflict) =>
      conflict
        .columns(["source_event_id", "recipient_user_id", "type"])
        .doNothing(),
    )
    .returning("id")
    .executeTakeFirst();

  if (inserted) return inserted.id;

  const existing = await database
    .selectFrom("notifications")
    .select("id")
    .where("source_event_id", "=", input.sourceEventId)
    .where("recipient_user_id", "=", input.recipientUserId)
    .where("type", "=", input.type)
    .executeTakeFirstOrThrow();
  return existing.id;
}

/** Which of these people were sent a calendar entry for this workshop. */
export async function listCalendarInvitedUserIds(
  database: DatabaseExecutor,
  workshopId: string,
  userIds: readonly string[],
): Promise<Set<string>> {
  const rows = await database
    .selectFrom("notification_deliveries as d")
    .innerJoin("notifications as n", "n.id", "d.notification_id")
    .select("n.recipient_user_id")
    .distinct()
    .where("n.recipient_user_id", "in", [...userIds])
    .where("d.channel", "=", "email")
    .where("d.status", "=", "sent")
    .where(sql<string>`d.payload->'calendar'->>'workshopId'`, "=", workshopId)
    .execute();
  return new Set(rows.map((row) => row.recipient_user_id));
}

export async function createDelivery(
  database: DatabaseExecutor,
  input: {
    notificationId: string;
    channel: NotificationChannel;
    status: NotificationDeliveryStatus;
    /** Which queue an email waits in; irrelevant for other channels. */
    lane?: NotificationDeliveryLane;
    destination: string | null;
    payload: Json | null;
    sentAt: Date | null;
  },
): Promise<void> {
  await database
    .insertInto("notification_deliveries")
    .values({
      id: crypto.randomUUID(),
      notification_id: input.notificationId,
      digest_id: null,
      channel: input.channel,
      status: input.status,
      lane: input.lane ?? "transactional",
      destination: input.destination,
      payload: input.payload,
      locked_until: null,
      provider_message_id: null,
      last_error: null,
      sent_at: input.sentAt,
    })
    .onConflict((conflict) =>
      conflict.columns(["notification_id", "channel"]).doNothing(),
    )
    .execute();
}

/** Email-backlog gauge for the ops heartbeat. */
export async function getEmailDeliveryBacklog(
  database: DatabaseExecutor,
): Promise<number> {
  const row = await database
    .selectFrom("notification_deliveries")
    .select((eb) => eb.fn.count<number>("id").as("total"))
    .where("channel", "=", "email")
    .where("status", "in", ["pending", "processing"])
    .executeTakeFirst();
  return Number(row?.total ?? 0);
}

export type ClaimedDelivery = Selectable<NotificationDeliveryTable>;

export async function claimEmailDeliveries(
  database: Kysely<Database>,
  input: {
    /** Transactional emails claimed at most. */
    limit: number;
    /** Bulk emails claimed at most; 0 while the bulk lane rests. */
    bulkLimit: number;
    /** True while the transactional lane rests (the provider throttled it). */
    transactionalPaused?: boolean;
    leaseUntil: Date;
    now: Date;
    maxAttempts: number;
    /**
     * Opening quiet-hour occurrences failed globally or was incomplete: hold
     * originals for users with an enabled schedule fail-closed, narrowed to
     * `holdScheduleUserIds` when the affected accounts are known. Digests and
     * overridden notifications remain claimable.
     */
    holdEnabledSchedules?: boolean;
    holdScheduleUserIds?: readonly string[];
  },
): Promise<ClaimedDelivery[]> {
  const holdScheduleUserIds = [...(input.holdScheduleUserIds ?? [])];
  const holdsRecipient =
    input.holdEnabledSchedules === true
      ? sql<boolean>`true`
      : holdScheduleUserIds.length > 0
        ? sql<boolean>`n.recipient_user_id = any(${holdScheduleUserIds}::uuid[])`
        : sql<boolean>`false`;
  // A row saved with the database's now() has microseconds and `now` whole
  // milliseconds: due means saved before the next millisecond.
  const dueBefore = new Date(input.now.getTime() + 1);
  return await database.transaction().execute(async (transaction) => {
    // One lane at a time: transactional mail first, bulk mail behind it and
    // capped, so a course-wide notice can never hold up a receipt.
    async function claimLane(
      lane: NotificationDeliveryLane,
      limit: number,
    ): Promise<ClaimedDelivery[]> {
      if (limit <= 0) return [];
      const rows = await transaction
        .selectFrom("notification_deliveries")
        .selectAll()
        .where("channel", "=", "email")
        .where("lane", "=", lane)
        // Queued before the account was closed.
        .where(
          sql<boolean>`not exists (
            select 1
            from notifications n
            join users u on u.id = n.recipient_user_id
            where n.id = notification_deliveries.notification_id
              and u.is_deleted and n.type <> 'auth.account_deactivated'
          ) and not exists (
            select 1
            from notification_digests d
            join notification_quiet_hours_occurrences o on o.id = d.occurrence_id
            join users u on u.id = o.user_id
            where d.id = notification_deliveries.digest_id and u.is_deleted
          )`,
        )
        // Held original notification deliveries wait out the user's quiet
        // hours and are skipped when the window ends; digest emails are not
        // held. Notifications created while a temporary override was active
        // are released at claim time too. The filter leaves held rows
        // untouched (no attempt burned, lease kept) so the finalizer sees
        // them exactly as they were queued.
        .where(
          sql<boolean>`(
            notification_deliveries.digest_id is not null
            or not exists (
              select 1
              from notifications n
              where n.id = notification_deliveries.notification_id
                and not n.breaks_quiet_hours
                and (
                  exists (
                    select 1
                    from notification_quiet_hours_occurrences o
                    where o.user_id = n.recipient_user_id
                      and o.status = 'open'
                      and n.created_at >= o.scheduled_start_at
                      and n.created_at < o.scheduled_end_at
                      and not exists (
                        select 1
                        from notification_quiet_hours_overrides ov
                        where ov.user_id = n.recipient_user_id
                          and ov.starts_at <= n.created_at
                          and n.created_at < coalesce(ov.ended_at, ov.expires_at)
                      )
                  )
                  or (
                    ${holdsRecipient}
                    and exists (
                      select 1
                      from notification_quiet_hours_schedules s
                      where s.user_id = n.recipient_user_id
                        and s.enabled
                    )
                    and not exists (
                      select 1
                      from notification_quiet_hours_overrides ov
                      where ov.user_id = n.recipient_user_id
                        and ov.starts_at <= n.created_at
                        and n.created_at < coalesce(ov.ended_at, ov.expires_at)
                    )
                  )
                )
            )
          )`,
        )
        .where((expression) =>
          expression.or([
            expression.and([
              expression("status", "=", "pending"),
              expression("next_attempt_at", "<", dueBefore),
            ]),
            expression.and([
              expression("status", "=", "processing"),
              expression("locked_until", "<", input.now),
            ]),
          ]),
        )
        // Attempts increment at claim time (below) so a delivery that
        // crashes the worker still burns attempts and stops being claimed.
        .where("attempt_count", "<", input.maxAttempts)
        .orderBy("next_attempt_at", "asc")
        .orderBy("created_at", "asc")
        .forUpdate()
        .skipLocked()
        .limit(limit)
        .execute();

      if (rows.length === 0) return [];

      await transaction
        .updateTable("notification_deliveries")
        .set((eb) => ({
          status: "processing" as const,
          locked_until: input.leaseUntil,
          last_error: null,
          updated_at: input.now,
          attempt_count: eb("attempt_count", "+", 1),
        }))
        .where(
          "id",
          "in",
          rows.map((row) => row.id),
        )
        .execute();

      return rows.map((row) => ({
        ...row,
        status: "processing" as const,
        locked_until: input.leaseUntil,
        last_error: null,
        updated_at: input.now,
        attempt_count: row.attempt_count + 1,
      }));
    }

    const transactional = await claimLane(
      "transactional",
      input.transactionalPaused ? 0 : input.limit,
    );
    const bulk = await claimLane("bulk", input.bulkLimit);
    return [...transactional, ...bulk];
  });
}

/**
 * Moves the lease of deliveries still being sent. The worker calls it when
 * a batch has used half its lease, so a slow provider cannot make the batch
 * outlive the lease and be re-claimed (and re-sent) by another worker.
 */
export async function extendDeliveryLeases(
  database: DatabaseExecutor,
  input: { deliveryIds: readonly string[]; from: Date; to: Date },
): Promise<void> {
  if (input.deliveryIds.length === 0) return;
  await database
    .updateTable("notification_deliveries")
    .set({ locked_until: input.to })
    .where("id", "in", [...input.deliveryIds])
    .where("status", "=", "processing")
    .where("locked_until", "=", input.from)
    .execute();
}

/**
 * `lockedUntil` on the mark functions below is a fence: the update only
 * applies while this worker still owns the lease it got at claim time.
 * A send that outlives its lease and gets re-claimed elsewhere can no
 * longer clobber the new owner's state with a stale mark.
 */

export async function markDeliverySent(
  database: DatabaseExecutor,
  input: {
    deliveryId: string;
    providerMessageId: string | null;
    now: Date;
    lockedUntil: Date;
  },
): Promise<void> {
  await database
    .updateTable("notification_deliveries")
    .set({
      status: "sent",
      sent_at: input.now,
      provider_message_id: input.providerMessageId,
      locked_until: null,
      last_error: null,
      updated_at: input.now,
    })
    .where("id", "=", input.deliveryId)
    .where("status", "=", "processing")
    .where("locked_until", "=", input.lockedUntil)
    .execute();
}

export async function markDeliveryRetry(
  database: DatabaseExecutor,
  input: {
    deliveryId: string;
    nextAttemptAt: Date;
    error: string;
    now: Date;
    lockedUntil: Date;
    /**
     * Give the attempt back: the provider asked us to wait (a throttle),
     * which says nothing about this message, so it must not count toward
     * the message's attempts.
     */
    rewindAttempt?: boolean;
  },
): Promise<void> {
  await database
    .updateTable("notification_deliveries")
    .set({
      status: "pending",
      next_attempt_at: input.nextAttemptAt,
      locked_until: null,
      last_error: input.error,
      updated_at: input.now,
      ...(input.rewindAttempt
        ? { attempt_count: sql<number>`greatest(attempt_count - 1, 0)` }
        : {}),
    })
    .where("id", "=", input.deliveryId)
    .where("status", "=", "processing")
    .where("locked_until", "=", input.lockedUntil)
    .execute();
}

export async function markDeliveryFailed(
  database: DatabaseExecutor,
  input: {
    deliveryId: string;
    error: string;
    now: Date;
    lockedUntil: Date;
  },
): Promise<void> {
  await database
    .updateTable("notification_deliveries")
    .set({
      status: "failed",
      locked_until: null,
      last_error: input.error,
      updated_at: input.now,
    })
    .where("id", "=", input.deliveryId)
    .where("status", "=", "processing")
    .where("locked_until", "=", input.lockedUntil)
    .execute();
}

/**
 * Sends one notification signal (see notification-signal.ts) to every
 * listening API process. pg_notify counts as a write, so it reaches the
 * primary even from the read-replica API.
 */
export async function publishSignal(
  database: Kysely<Database>,
  payload: string,
): Promise<void> {
  await sql`select pg_notify(${NOTIFICATION_SIGNAL_CHANNEL}, ${payload})`.execute(
    database,
  );
}

/** Sends one learning signal (see notification-signal.ts), as above. */
export async function publishLearningSignal(
  database: Kysely<Database>,
  payload: string,
): Promise<void> {
  await sql`select pg_notify(${LEARNING_SIGNAL_CHANNEL}, ${payload})`.execute(
    database,
  );
}

/** Sends one coding signal (see notification-signal.ts), as above. */
export async function publishCodingSignal(
  database: Kysely<Database>,
  payload: string,
): Promise<void> {
  await sql`select pg_notify(${CODING_SIGNAL_CHANNEL}, ${payload})`.execute(
    database,
  );
}
