import crypto from "node:crypto";

import type {
  DatabaseExecutor,
  Json,
  NotificationDigestChannel,
  NotificationDigestTable,
  NotificationQuietHoursOccurrenceTable,
  NotificationQuietHoursOverrideTable,
  NotificationQuietHoursScheduleTable,
  PushDeliverySource,
} from "@veolms/database";
import { sql, type Selectable } from "kysely";

export type NotificationQuietHoursScheduleRow =
  Selectable<NotificationQuietHoursScheduleTable>;
export type NotificationQuietHoursOverrideRow =
  Selectable<NotificationQuietHoursOverrideTable>;
export type NotificationQuietHoursOccurrenceRow =
  Selectable<NotificationQuietHoursOccurrenceTable>;
export type NotificationDigestRow = Selectable<NotificationDigestTable>;

export interface HeldEmailNotification {
  id: string;
  type: string;
  category: string;
  title: string;
  body: string;
  deep_link: string | null;
  created_at: Date;
  /** The exact PostgreSQL timestamp (microsecond precision), for paging. */
  created_at_token: string;
  /** The delivery's lane: "transactional" or "bulk". */
  lane: string;
  delivery_id: string;
  destination: string | null;
}

export interface HeldPushNotification {
  id: string;
  type: string;
  category: string;
  title: string;
  body: string;
  deep_link: string | null;
  created_at: Date;
  /** The exact PostgreSQL timestamp (microsecond precision), for paging. */
  created_at_token: string;
  delivery_id: string;
}

export interface RecentEmailDigestMissingDelivery extends NotificationDigestRow {
  user_id: string;
}

export interface RecentPushDigestMissingDelivery extends NotificationDigestRow {
  user_id: string;
}

export interface NewDigestInput {
  id?: string;
  occurrenceId: string;
  channel: NotificationDigestChannel;
  notificationCount: number;
  payload: Json;
  /** "bulk" when every held item was bulk-lane mail; else "transactional". */
  lane?: "transactional" | "bulk";
}

export interface NewDigestEmailDeliveryInput {
  digestId: string;
  destination: string;
  payload: Json;
  lane?: "transactional" | "bulk";
}

export interface NewDigestPushDeliveryInput {
  userId: string;
  digestId: string;
  dedupeKey: string;
  payload: Json;
  expiresAt: Date;
}

export interface ListHeldNotificationsInput {
  userId: string;
  /** Only notifications created at or before the occurrence's scheduled end. */
  effectiveEnd: Date;
  /** A processing lease older than this is stale and can be held/skipped. */
  now: Date;
  /** Page size for keyset pagination. */
  limit: number;
  /**
   * Exact PostgreSQL timestamp token (microsecond precision) plus id, so a
   * page that ends mid-microsecond never repeats or skips rows.
   */
  after?: { createdAtToken: string; id: string };
}

/** One quiet window that is in force right now, per user (at most one). */
export interface ActiveWindowRow {
  user_id: string;
  timezone: string;
  local_date: string;
  scheduled_start_at: Date;
  scheduled_end_at: Date;
}

/**
 * The recipients quiet-hours delivery needs from Auth: the public
 * notification-recipient lookup, so this module never queries `users`
 * itself. The processor and routes pass Auth's implementation.
 */
export interface QuietHoursRecipientDirectory {
  /**
   * Resolves emails for the given user ids, in one batch. Unknown ids are
   * simply absent from the result.
   */
  listRecipientsByIds(userIds: readonly string[]): Promise<
    {
      id: string;
      email: string | null;
      isDeleted?: boolean;
      calendarInvites?: boolean | null;
    }[]
  >;
}

/**
 * Serializes one account's quiet-hours edits (schedule, overrides) in one
 * transaction, so two requests cannot double-insert an override or race an
 * occurrence's finalization.
 */
export async function lockUserQuietHours(
  database: DatabaseExecutor,
  userId: string,
): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtextextended(${`veolms:notification-quiet-hours:${userId}`}, 0))`.execute(
    database,
  );
}

/**
 * One finalizer leader at a time across API processes. Transaction-scoped:
 * it ends with the worker's finalization transaction.
 */
export async function tryLockQuietHoursFinalizer(
  database: DatabaseExecutor,
  lockKey: number,
): Promise<boolean> {
  const result = await sql<{ locked: boolean }>`
    select pg_try_advisory_xact_lock(${sql.lit(lockKey)}) as locked
  `.execute(database);
  return result.rows[0]?.locked === true;
}

export async function findSchedule(
  database: DatabaseExecutor,
  userId: string,
): Promise<NotificationQuietHoursScheduleRow | undefined> {
  return await database
    .selectFrom("notification_quiet_hours_schedules")
    .selectAll()
    .where("user_id", "=", userId)
    .executeTakeFirst();
}

/**
 * Creates or updates the one-per-user schedule. `enabled` omitted keeps the
 * current on/off state; the times and timezone are always replaced.
 */
export async function upsertSchedule(
  database: DatabaseExecutor,
  input: {
    userId: string;
    timezone: string;
    startTime: string;
    endTime: string;
    enabled: boolean | undefined;
    now: Date;
  },
): Promise<NotificationQuietHoursScheduleRow> {
  return await database
    .insertInto("notification_quiet_hours_schedules")
    .values({
      user_id: input.userId,
      timezone: input.timezone,
      start_time: input.startTime,
      end_time: input.endTime,
      enabled: input.enabled ?? true,
      updated_at: input.now,
    })
    .onConflict((conflict) =>
      conflict.column("user_id").doUpdateSet((expression) => ({
        timezone: input.timezone,
        start_time: input.startTime,
        end_time: input.endTime,
        enabled:
          input.enabled === undefined
            ? expression.ref("notification_quiet_hours_schedules.enabled")
            : input.enabled,
        updated_at: input.now,
      })),
    )
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** Turns the saved schedule off, keeping the times so re-enabling restores it. */
export async function disableSchedule(
  database: DatabaseExecutor,
  userId: string,
  now: Date,
): Promise<NotificationQuietHoursScheduleRow | undefined> {
  return await database
    .updateTable("notification_quiet_hours_schedules")
    .set({ enabled: false, updated_at: now })
    .where("user_id", "=", userId)
    .returningAll()
    .executeTakeFirst();
}

/** The zones PostgreSQL knows among the candidates (validated at the API). */
export async function supportedTimeZones(
  database: DatabaseExecutor,
  candidates: readonly string[],
): Promise<string[]> {
  if (candidates.length === 0) return [];
  const result = await sql<{ name: string }>`
    select name from pg_timezone_names
    where name = any(${[...candidates]}::text[])
  `.execute(database);
  return result.rows.map((row) => row.name);
}

/**
 * The quiet-hours window in force right now for one schedule, or no row when
 * the schedule is off-duty. Computed in PostgreSQL so DST transitions and
 * overnight windows (start after end: runs from start tonight until end
 * tomorrow) resolve exactly as `at time zone` does. A wall-clock interval
 * that resolves to invalid absolute bounds (end not after start, as can
 * happen across a daylight-saving gap) is treated as off-duty.
 */
export async function currentWindowForSchedule(
  database: DatabaseExecutor,
  input: {
    timezone: string;
    startTime: string;
    endTime: string;
    now: Date;
  },
): Promise<ActiveWindowRow | undefined> {
  const result = await sql<ActiveWindowRow>`
    with s as (
      select
        ${input.timezone}::text as timezone,
        ${input.startTime}::time as start_time,
        ${input.endTime}::time as end_time
    ),
    w as (
      select
        (${input.now}::timestamptz at time zone s.timezone)::date as today,
        (${input.now}::timestamptz at time zone s.timezone)::time as local_time
      from s
    ),
    bounds as (
      select
        s.timezone,
        case
          when s.start_time <= s.end_time then to_char(w.today, 'YYYY-MM-DD')
          when w.local_time >= s.start_time then to_char(w.today, 'YYYY-MM-DD')
          else to_char(w.today - 1, 'YYYY-MM-DD')
        end as local_date,
        case
          when s.start_time <= s.end_time
            then (w.today + s.start_time) at time zone s.timezone
          when w.local_time >= s.start_time
            then (w.today + s.start_time) at time zone s.timezone
          else ((w.today - 1) + s.start_time) at time zone s.timezone
        end as scheduled_start_at,
        case
          when s.start_time <= s.end_time
            then (w.today + s.end_time) at time zone s.timezone
          when w.local_time >= s.start_time
            then ((w.today + 1) + s.end_time) at time zone s.timezone
          else (w.today + s.end_time) at time zone s.timezone
        end as scheduled_end_at
      from w, s
      where
        (
          s.start_time < s.end_time
          and w.local_time >= s.start_time
          and w.local_time < s.end_time
        )
        or (
          s.start_time > s.end_time
          and (w.local_time >= s.start_time or w.local_time < s.end_time)
        )
    )
    select b.*
    from bounds b
    where b.scheduled_end_at > b.scheduled_start_at
  `.execute(database);
  return result.rows[0];
}

/**
 * The absolute bounds a schedule's window resolves to at `now`, valid or
 * not. The opener and the schedule-edit path use this to revalidate: a
 * window whose bounds are invalid (a DST gap, or equal times) must not be
 * persisted as an occurrence. Null when the schedule is off-duty now.
 */
export async function resolveWindowBounds(
  database: DatabaseExecutor,
  input: {
    timezone: string;
    startTime: string;
    endTime: string;
    now: Date;
  },
): Promise<ActiveWindowRow | undefined> {
  const result = await sql<ActiveWindowRow>`
    with s as (
      select
        ${input.timezone}::text as timezone,
        ${input.startTime}::time as start_time,
        ${input.endTime}::time as end_time
    ),
    w as (
      select
        (${input.now}::timestamptz at time zone s.timezone)::date as today,
        (${input.now}::timestamptz at time zone s.timezone)::time as local_time
      from s
    )
    select
      s.timezone,
      case
        when s.start_time <= s.end_time then to_char(w.today, 'YYYY-MM-DD')
        when w.local_time >= s.start_time then to_char(w.today, 'YYYY-MM-DD')
        else to_char(w.today - 1, 'YYYY-MM-DD')
      end as local_date,
      case
        when s.start_time <= s.end_time
          then (w.today + s.start_time) at time zone s.timezone
        when w.local_time >= s.start_time
          then (w.today + s.start_time) at time zone s.timezone
        else ((w.today - 1) + s.start_time) at time zone s.timezone
      end as scheduled_start_at,
      case
        when s.start_time <= s.end_time
          then (w.today + s.end_time) at time zone s.timezone
        when w.local_time >= s.start_time
          then ((w.today + 1) + s.end_time) at time zone s.timezone
        else (w.today + s.end_time) at time zone s.timezone
      end as scheduled_end_at
    from w, s
    where
      (
        s.start_time < s.end_time
        and w.local_time >= s.start_time
        and w.local_time < s.end_time
      )
      or (
        s.start_time > s.end_time
        and (w.local_time >= s.start_time or w.local_time < s.end_time)
      )
  `.execute(database);
  return result.rows[0];
}

/**
 * The windows in force right now for every enabled schedule, bounded per
 * worker cycle. The materialized CTE drops schedules whose zone PostgreSQL
 * cannot use before any `at time zone` is evaluated (see the learning
 * reminder worker for the same guard).
 *
 * Users who already have an open occurrence for the same window are
 * excluded before the batch limit, so the bounded pass always makes
 * progress across eligible accounts instead of re-selecting the same first
 * page forever (the insert conflict guard still handles concurrent openers).
 */
export async function listWindowsToOpen(
  database: DatabaseExecutor,
  input: { now: Date; limit: number },
): Promise<ActiveWindowRow[]> {
  const result = await sql<ActiveWindowRow>`
    with s as materialized (
      select *
      from notification_quiet_hours_schedules
      where enabled
        and timezone in (select name from pg_timezone_names)
    ),
    w as (
      select
        s.user_id,
        s.timezone,
        s.start_time,
        s.end_time,
        (${input.now}::timestamptz at time zone s.timezone)::date as today,
        (${input.now}::timestamptz at time zone s.timezone)::time as local_time
      from s
    ),
    bounds as (
      select
        w.user_id,
        w.timezone,
        case
          when w.start_time <= w.end_time then to_char(w.today, 'YYYY-MM-DD')
          when w.local_time >= w.start_time then to_char(w.today, 'YYYY-MM-DD')
          else to_char(w.today - 1, 'YYYY-MM-DD')
        end as local_date,
        case
          when w.start_time <= w.end_time
            then (w.today + w.start_time) at time zone w.timezone
          when w.local_time >= w.start_time
            then (w.today + w.start_time) at time zone w.timezone
          else ((w.today - 1) + w.start_time) at time zone w.timezone
        end as scheduled_start_at,
        case
          when w.start_time <= w.end_time
            then (w.today + w.end_time) at time zone w.timezone
          when w.local_time >= w.start_time
            then ((w.today + 1) + w.end_time) at time zone w.timezone
          else (w.today + w.end_time) at time zone w.timezone
        end as scheduled_end_at
      from w
      where
        (
          w.start_time < w.end_time
          and w.local_time >= w.start_time
          and w.local_time < w.end_time
        )
        or (
          w.start_time > w.end_time
          and (w.local_time >= w.start_time or w.local_time < w.end_time)
        )
    )
    select b.*
    from bounds b
    -- Only windows whose absolute bounds are valid (a wall-clock interval
    -- that crosses a daylight-saving gap can resolve to end-before-start).
    where b.scheduled_end_at > b.scheduled_start_at
      and not exists (
        select 1
        from notification_quiet_hours_occurrences o
        where o.user_id = b.user_id
          and o.status = 'open'
          and o.local_date = b.local_date::date
      )
    order by b.user_id
    limit ${input.limit}
  `.execute(database);
  return result.rows;
}

/**
 * Opens a window as a durable occurrence. The partial unique index on
 * (user_id, local_date) where status = 'open' makes this idempotent across
 * concurrent workers and across retries; a second opener gets no row.
 */
export async function openOccurrence(
  database: DatabaseExecutor,
  input: {
    userId: string;
    localDate: string;
    scheduledStartAt: Date;
    scheduledEndAt: Date;
    now: Date;
  },
): Promise<{ created: boolean }> {
  const result = await sql<{ id: string }>`
    insert into notification_quiet_hours_occurrences (
      id, user_id, local_date, scheduled_start_at, scheduled_end_at,
      status, ended_at, updated_at
    )
    values (
      ${crypto.randomUUID()}, ${input.userId}, ${input.localDate},
      ${input.scheduledStartAt}, ${input.scheduledEndAt},
      'open', null, ${input.now}
    )
    on conflict (user_id, local_date) where status = 'open' do nothing
    returning id
  `.execute(database);
  return { created: result.rows.length > 0 };
}

export async function findOpenOccurrence(
  database: DatabaseExecutor,
  userId: string,
): Promise<NotificationQuietHoursOccurrenceRow | undefined> {
  return await database
    .selectFrom("notification_quiet_hours_occurrences")
    .selectAll()
    .where("user_id", "=", userId)
    .where("status", "=", "open")
    .orderBy("scheduled_start_at", "asc")
    .limit(1)
    .executeTakeFirst();
}

/**
 * Claims windows whose scheduled end has passed, for the finalizer. Row
 * locks plus SKIP LOCKED stop two workers digesting the same window.
 */
export async function claimDueOccurrences(
  database: DatabaseExecutor,
  input: { now: Date; limit: number },
): Promise<NotificationQuietHoursOccurrenceRow[]> {
  return await database
    .selectFrom("notification_quiet_hours_occurrences")
    .selectAll()
    .where("status", "=", "open")
    .where("scheduled_end_at", "<=", input.now)
    .orderBy("scheduled_end_at", "asc")
    .orderBy("id", "asc")
    .forUpdate()
    .skipLocked()
    .limit(input.limit)
    .execute();
}

/**
 * Atomically claims one open occurrence for digestion. Only one caller can
 * move it to `digested`, so a crash or a racing worker never double-digests.
 */
export async function markOccurrenceDigested(
  database: DatabaseExecutor,
  input: {
    occurrenceId: string;
    endedAt: Date;
    now: Date;
  },
): Promise<boolean> {
  const result = await database
    .updateTable("notification_quiet_hours_occurrences")
    .set({ status: "digested", ended_at: input.endedAt, updated_at: input.now })
    .where("id", "=", input.occurrenceId)
    .where("status", "=", "open")
    .returning("id")
    .executeTakeFirst();
  return result !== undefined;
}

/**
 * Recomputes an open window's absolute instants from the occurrence's own
 * local start day (unchanged by the edit) and the new times/zone. Used when
 * the student edits the schedule mid-window: the window keeps its anchor day
 * and simply shifts its end (a DST move or a shorter schedule).
 *
 * Returns the updated row, or the unchanged row when the edit makes the
 * window empty (equal times) or its DST-resolved bounds invalid (end not
 * after start): the caller finalizes such a window instead.
 */
export async function recomputeOccurrenceWindow(
  database: DatabaseExecutor,
  input: {
    occurrenceId: string;
    timezone: string;
    startTime: string;
    endTime: string;
    now: Date;
  },
): Promise<NotificationQuietHoursOccurrenceRow | undefined> {
  if (input.startTime === input.endTime) {
    return await database
      .selectFrom("notification_quiet_hours_occurrences")
      .selectAll()
      .where("id", "=", input.occurrenceId)
      .where("status", "=", "open")
      .executeTakeFirst();
  }
  const result = await sql<{
    id: string;
    scheduled_start_at: Date;
    scheduled_end_at: Date;
    status: string;
    ended_at: Date | null;
    local_date: Date;
    user_id: string;
    created_at: Date;
    updated_at: Date;
  }>`
    update notification_quiet_hours_occurrences
    set
      scheduled_start_at = (local_date + ${input.startTime}::time) at time zone ${input.timezone},
      scheduled_end_at = case
        when ${input.startTime}::time <= ${input.endTime}::time
          then (local_date + ${input.endTime}::time) at time zone ${input.timezone}
        else ((local_date + 1) + ${input.endTime}::time) at time zone ${input.timezone}
      end,
      updated_at = ${input.now}
    where id = ${input.occurrenceId}
      and status = 'open'
      and (local_date + ${input.startTime}::time) at time zone ${input.timezone}
        < case
          when ${input.startTime}::time <= ${input.endTime}::time
            then (local_date + ${input.endTime}::time) at time zone ${input.timezone}
          else ((local_date + 1) + ${input.endTime}::time) at time zone ${input.timezone}
        end
    returning *
  `.execute(database);
  if (result.rows[0])
    return result.rows[0] as NotificationQuietHoursOccurrenceRow;
  // The edit made the window empty or invalid (a DST gap can resolve to
  // end <= start): leave the row as it is; the caller finalizes it.
  return await database
    .selectFrom("notification_quiet_hours_occurrences")
    .selectAll()
    .where("id", "=", input.occurrenceId)
    .where("status", "=", "open")
    .executeTakeFirst();
}

/**
 * The override rows that are live at `now` (not cancelled, and their
 * coverage has not expired), most effective first. A "today" and a
 * "duration" override may both be live at once; the API presents the one
 * that ends last. Cancelled rows are excluded: their interval is kept only
 * so claims and the finalizer can recognize notifications that arrived
 * during the override.
 */
export async function findActiveOverrides(
  database: DatabaseExecutor,
  userId: string,
  now: Date,
): Promise<NotificationQuietHoursOverrideRow[]> {
  return await database
    .selectFrom("notification_quiet_hours_overrides")
    .selectAll()
    .where("user_id", "=", userId)
    .where("ended_at", "is", null)
    .where("expires_at", ">", now)
    .orderBy("expires_at", "desc")
    .execute();
}

/**
 * The "next local midnight" and "end of today's window" for a schedule,
 * computed in PostgreSQL. The service picks the greater of the two as the
 * coverage end of a "skip today" override, so it also covers an overnight
 * window that started yesterday and continues into today, and the window
 * that starts later today.
 */
export async function todayOverrideCoverage(
  database: DatabaseExecutor,
  input: {
    timezone: string;
    startTime: string;
    endTime: string;
    now: Date;
  },
): Promise<{ localDate: string; nextMidnight: Date; windowEnd: Date | null }> {
  const result = await sql<{
    local_date: string;
    next_midnight: Date;
    window_end: Date | null;
  }>`
    with s as (
      select
        ${input.timezone}::text as timezone,
        ${input.startTime}::time as start_time,
        ${input.endTime}::time as end_time
    ),
    w as (
      select (${input.now}::timestamptz at time zone s.timezone)::date as today
      from s
    )
    select
      to_char(w.today, 'YYYY-MM-DD') as local_date,
      (w.today + 1) at time zone s.timezone as next_midnight,
      case
        when s.start_time < s.end_time
          then (w.today + s.end_time) at time zone s.timezone
        when s.start_time > s.end_time
          then ((w.today + 1) + s.end_time) at time zone s.timezone
        else null
      end as window_end
    from w, s
  `.execute(database);
  const row = result.rows[0]!;
  return {
    localDate: row.local_date,
    nextMidnight: row.next_midnight,
    windowEnd: row.window_end,
  };
}

/**
 * Creates a "skip today" override for one local day, returning the existing
 * live one when the student (or a retry) taps twice: idempotent, one active
 * per day. A cancelled override keeps its row but frees the day's slot.
 */
export async function insertTodayOverride(
  database: DatabaseExecutor,
  input: {
    userId: string;
    localDate: string;
    startsAt: Date;
    expiresAt: Date;
    now: Date;
  },
): Promise<{ override: NotificationQuietHoursOverrideRow; created: boolean }> {
  const inserted = await database
    .insertInto("notification_quiet_hours_overrides")
    .values({
      id: crypto.randomUUID(),
      user_id: input.userId,
      kind: "today",
      local_date: input.localDate,
      starts_at: input.startsAt,
      expires_at: input.expiresAt,
      ended_at: null,
      updated_at: input.now,
    })
    .onConflict((conflict) =>
      conflict
        .columns(["user_id", "local_date"])
        .where("kind", "=", "today")
        .where("ended_at", "is", null)
        .doNothing(),
    )
    .returningAll()
    .executeTakeFirst();
  if (inserted) return { override: inserted, created: true };
  const existing = await database
    .selectFrom("notification_quiet_hours_overrides")
    .selectAll()
    .where("user_id", "=", input.userId)
    .where(sql<boolean>`local_date = ${input.localDate}::date`)
    .where("kind", "=", "today")
    .where("ended_at", "is", null)
    .executeTakeFirstOrThrow();
  return { override: existing, created: false };
}

/**
 * Starts or extends the single live "duration" override. An active override
 * is extended to the new expiry only when the new expiry is later (never
 * shrunk); otherwise it is left as it is. A fresh override is inserted.
 */
export async function upsertDurationOverride(
  database: DatabaseExecutor,
  input: {
    userId: string;
    startsAt: Date;
    expiresAt: Date;
    now: Date;
  },
): Promise<NotificationQuietHoursOverrideRow> {
  const extended = await database
    .updateTable("notification_quiet_hours_overrides")
    .set({ expires_at: input.expiresAt, updated_at: input.now })
    .where("user_id", "=", input.userId)
    .where("kind", "=", "duration")
    .where("ended_at", "is", null)
    .where("expires_at", ">", input.now)
    .where("expires_at", "<", input.expiresAt)
    .returningAll()
    .executeTakeFirst();
  if (extended) return extended;
  const existing = await database
    .selectFrom("notification_quiet_hours_overrides")
    .selectAll()
    .where("user_id", "=", input.userId)
    .where("kind", "=", "duration")
    .where("ended_at", "is", null)
    .where("expires_at", ">", input.now)
    .orderBy("expires_at", "desc")
    .limit(1)
    .executeTakeFirst();
  if (existing) return existing;
  return await database
    .insertInto("notification_quiet_hours_overrides")
    .values({
      id: crypto.randomUUID(),
      user_id: input.userId,
      kind: "duration",
      local_date: null,
      starts_at: input.startsAt,
      expires_at: input.expiresAt,
      ended_at: null,
      updated_at: input.now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

/**
 * Cancels every live override (the "resume quiet hours" action). Live
 * coverage ends at `now` (`ended_at`), but the row and its original
 * `starts_at`..`expires_at` interval are kept so claims and the finalizer
 * can still tell which notifications arrived during the override; a new
 * override on the same day starts fresh without filling the gap.
 */
export async function cancelActiveOverrides(
  database: DatabaseExecutor,
  userId: string,
  now: Date,
): Promise<number> {
  const result = await database
    .updateTable("notification_quiet_hours_overrides")
    .set({ ended_at: now, updated_at: now })
    .where("user_id", "=", userId)
    .where("ended_at", "is", null)
    .where("expires_at", ">", now)
    .executeTakeFirst();
  return Number(result.numUpdatedRows ?? 0n);
}

/**
 * Removes override rows that can no longer affect claims or finalization:
 * cancelled rows whose live interval fully precedes the retention cutoff,
 * and expired live rows whose coverage did too. Kept until then so a digest
 * built late (after a crash) can still tell which notifications arrived
 * during an override and must not be held or skipped as suppressed.
 */
export async function deleteExpiredOverrides(
  database: DatabaseExecutor,
  input: { olderThan: Date; now: Date },
): Promise<number> {
  const result = await database
    .deleteFrom("notification_quiet_hours_overrides")
    .where("expires_at", "<", input.olderThan)
    .executeTakeFirst();
  return Number(result.numDeletedRows ?? 0n);
}

/**
 * Unread, unarchived original notifications whose email delivery is still
 * held (pending, or a stale processing lease) by an occurrence, and were not
 * created during an override (overrides release those individually).
 * Deliveries that carry an invoice attachment or a calendar update are
 * excluded: they are never replaced by a digest, so their original stays on
 * its own delivery path. Ordered by (created_at, id) for keyset pagination.
 */
export async function listHeldEmailNotifications(
  database: DatabaseExecutor,
  input: ListHeldNotificationsInput,
): Promise<HeldEmailNotification[]> {
  let query = database
    .selectFrom("notifications as n")
    .innerJoin("notification_deliveries as d", (join) =>
      join
        .onRef("d.notification_id", "=", "n.id")
        .on("d.channel", "=", "email")
        .on("d.digest_id", "is", null),
    )
    .select([
      "n.id",
      "n.type",
      "n.category",
      "n.title",
      "n.body",
      "n.deep_link",
      "n.created_at",
      sql<string>`to_char(n.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
        "created_at_token",
      ),
      "d.lane",
      "d.id as delivery_id",
      "d.destination",
    ])
    .where("n.recipient_user_id", "=", input.userId)
    .where("n.read_at", "is", null)
    .where("n.archived_at", "is", null)
    .where("n.created_at", "<=", input.effectiveEnd)
    .where(
      sql<boolean>`not exists (
        select 1
        from notification_quiet_hours_overrides ov
        where ov.user_id = n.recipient_user_id
          and ov.starts_at <= n.created_at
          and n.created_at < coalesce(ov.ended_at, ov.expires_at)
      )`,
    )
    // Invoice attachments and calendar updates cannot be carried by a
    // digest; their originals are never consolidated, so they are not
    // "held" for digest purposes.
    .where(
      sql<boolean>`(
        d.payload is null
        or (
          (d.payload->>'attachments') is null
          and (d.payload->>'calendar') is null
        )
      )`,
    )
    .where((eb) =>
      eb.or([
        eb("d.status", "=", "pending"),
        eb.and([
          eb("d.status", "=", "processing"),
          eb.or([
            eb("d.locked_until", "is", null),
            eb("d.locked_until", "<", input.now),
          ]),
        ]),
      ]),
    );
  if (input.after) {
    const after = input.after;
    query = query.where((eb) =>
      eb.or([
        sql<boolean>`n.created_at > ${after.createdAtToken}::timestamptz`,
        eb.and([
          sql<boolean>`n.created_at = ${after.createdAtToken}::timestamptz`,
          eb("n.id", ">", after.id),
        ]),
      ]),
    );
  }
  return await query
    .orderBy("n.created_at", "asc")
    .orderBy("n.id", "asc")
    .limit(input.limit)
    .execute();
}

/**
 * The app-push half of the same held scan: original notification pushes
 * still held by an occurrence, outside any override's coverage.
 */
export async function listHeldPushNotifications(
  database: DatabaseExecutor,
  input: ListHeldNotificationsInput,
): Promise<HeldPushNotification[]> {
  let query = database
    .selectFrom("notifications as n")
    .innerJoin("push_deliveries as p", (join) =>
      join
        .onRef("p.notification_id", "=", "n.id")
        .on("p.source", "=", "notification"),
    )
    .select([
      "n.id",
      "n.type",
      "n.category",
      "n.title",
      "n.body",
      "n.deep_link",
      "n.created_at",
      sql<string>`to_char(n.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
        "created_at_token",
      ),
      "p.id as delivery_id",
    ])
    .where("n.recipient_user_id", "=", input.userId)
    .where("n.read_at", "is", null)
    .where("n.archived_at", "is", null)
    .where("n.created_at", "<=", input.effectiveEnd)
    .where(
      sql<boolean>`not exists (
        select 1
        from notification_quiet_hours_overrides ov
        where ov.user_id = n.recipient_user_id
          and ov.starts_at <= n.created_at
          and n.created_at < coalesce(ov.ended_at, ov.expires_at)
      )`,
    )
    .where((eb) =>
      eb.or([
        eb("p.status", "=", "pending"),
        eb.and([
          eb("p.status", "=", "processing"),
          eb.or([
            eb("p.locked_until", "is", null),
            eb("p.locked_until", "<", input.now),
          ]),
        ]),
      ]),
    );
  if (input.after) {
    const after = input.after;
    query = query.where((eb) =>
      eb.or([
        sql<boolean>`n.created_at > ${after.createdAtToken}::timestamptz`,
        eb.and([
          sql<boolean>`n.created_at = ${after.createdAtToken}::timestamptz`,
          eb("n.id", ">", after.id),
        ]),
      ]),
    );
  }
  return await query
    .orderBy("n.created_at", "asc")
    .orderBy("n.id", "asc")
    .limit(input.limit)
    .execute();
}

export async function hasEligiblePushDevice(
  database: DatabaseExecutor,
  userId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("push_devices")
    .select("id")
    .where("user_id", "=", userId)
    .where("push_allowed", "=", true)
    .where("platform", "<>", "web")
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * Creates the durable digest artifact, returning the existing one if a
 * retry reaches the insert twice (the occurrence/channel unique key).
 */
export async function insertDigest(
  database: DatabaseExecutor,
  input: NewDigestInput,
): Promise<{ digest: NotificationDigestRow; created: boolean }> {
  const id = input.id ?? crypto.randomUUID();
  const inserted = await database
    .insertInto("notification_digests")
    .values({
      id,
      occurrence_id: input.occurrenceId,
      channel: input.channel,
      notification_count: input.notificationCount,
      lane: input.lane ?? "transactional",
      payload: input.payload,
    })
    .onConflict((conflict) =>
      conflict.columns(["occurrence_id", "channel"]).doNothing(),
    )
    .returningAll()
    .executeTakeFirst();
  if (inserted) return { digest: inserted, created: true };
  const existing = await database
    .selectFrom("notification_digests")
    .selectAll()
    .where("occurrence_id", "=", input.occurrenceId)
    .where("channel", "=", input.channel)
    .executeTakeFirstOrThrow();
  return { digest: existing, created: false };
}

/** Returns true when a new delivery row was inserted. */
export async function insertDigestEmailDelivery(
  database: DatabaseExecutor,
  input: NewDigestEmailDeliveryInput,
): Promise<boolean> {
  const inserted = await database
    .insertInto("notification_deliveries")
    .values({
      id: crypto.randomUUID(),
      notification_id: null,
      digest_id: input.digestId,
      channel: "email",
      status: "pending",
      lane: input.lane ?? "transactional",
      destination: input.destination,
      payload: input.payload,
      locked_until: null,
      provider_message_id: null,
      last_error: null,
      sent_at: null,
    })
    .onConflict((conflict) => conflict.doNothing())
    .returning("id")
    .executeTakeFirst();
  return inserted !== undefined;
}

/** Returns true when a new delivery row was inserted. */
export async function insertDigestPushDelivery(
  database: DatabaseExecutor,
  input: NewDigestPushDeliveryInput,
): Promise<boolean> {
  const inserted = await database
    .insertInto("push_deliveries")
    .values({
      id: crypto.randomUUID(),
      user_id: input.userId,
      source: "digest" satisfies PushDeliverySource,
      notification_id: null,
      dedupe_key: input.dedupeKey,
      payload: input.payload,
      status: "pending",
      pending_device_ids: null,
      locked_until: null,
      last_error: null,
      sent_at: null,
      expires_at: input.expiresAt,
    })
    .onConflict((conflict) => conflict.column("dedupe_key").doNothing())
    .returning("id")
    .executeTakeFirst();
  return inserted !== undefined;
}

/**
 * Marks held original email deliveries skipped when their window ends, up to
 * the window's scheduled end. They are never sent individually; eligible
 * unread ones are in the digest instead. Notifications created during an
 * override are outside this scope (they were released at creation), and so
 * are deliveries carrying an invoice attachment or calendar update (their
 * originals were never consolidated).
 */
export async function skipHeldEmailDeliveries(
  database: DatabaseExecutor,
  input: {
    userId: string;
    /** Only notifications created at or before the window ended are held. */
    effectiveEnd: Date;
    now: Date;
    reason: string;
  },
): Promise<number> {
  const result = await sql`
    update notification_deliveries d
    set status = 'skipped',
        last_error = ${input.reason},
        locked_until = null,
        updated_at = ${input.now}
    from notifications n
    where d.notification_id = n.id
      and n.recipient_user_id = ${input.userId}
      and n.created_at <= ${input.effectiveEnd}
      and d.channel = 'email'
      and d.digest_id is null
      and not exists (
        select 1
        from notification_quiet_hours_overrides ov
        where ov.user_id = n.recipient_user_id
          and ov.starts_at <= n.created_at
          and n.created_at < coalesce(ov.ended_at, ov.expires_at)
      )
      and (
        d.payload is null
        or (
          (d.payload->>'attachments') is null
          and (d.payload->>'calendar') is null
        )
      )
      and (
        d.status = 'pending'
        or (
          d.status = 'processing'
          and (d.locked_until is null or d.locked_until < ${input.now})
        )
      )
  `.execute(database);
  return Number(result.numAffectedRows ?? 0n);
}

export async function skipHeldPushDeliveries(
  database: DatabaseExecutor,
  input: {
    userId: string;
    /** Only notifications created at or before the window ended are held. */
    effectiveEnd: Date;
    now: Date;
    reason: string;
  },
): Promise<number> {
  const result = await sql`
    update push_deliveries p
    set status = 'skipped',
        last_error = ${input.reason},
        locked_until = null,
        updated_at = ${input.now}
    from notifications n
    where p.notification_id = n.id
      and n.recipient_user_id = ${input.userId}
      and n.created_at <= ${input.effectiveEnd}
      and p.source = 'notification'
      and p.notification_id is not null
      and not exists (
        select 1
        from notification_quiet_hours_overrides ov
        where ov.user_id = n.recipient_user_id
          and ov.starts_at <= n.created_at
          and n.created_at < coalesce(ov.ended_at, ov.expires_at)
      )
      and (
        p.status = 'pending'
        or (
          p.status = 'processing'
          and (p.locked_until is null or p.locked_until < ${input.now})
        )
      )
  `.execute(database);
  return Number(result.numAffectedRows ?? 0n);
}

/** Recent email digests whose delivery is missing (a crash recovery pass). */
export async function listRecentEmailDigestsMissingDelivery(
  database: DatabaseExecutor,
  input: { since: Date; limit: number },
): Promise<RecentEmailDigestMissingDelivery[]> {
  return await database
    .selectFrom("notification_digests as d")
    .innerJoin(
      "notification_quiet_hours_occurrences as o",
      "o.id",
      "d.occurrence_id",
    )
    .selectAll("d")
    .select("o.user_id as user_id")
    .where("d.channel", "=", "email")
    .where("d.created_at", ">=", input.since)
    .where(
      sql<boolean>`not exists (
        select 1
        from notification_deliveries nd
        where nd.digest_id = d.id and nd.channel = 'email'
      )`,
    )
    .orderBy("d.created_at", "asc")
    .limit(input.limit)
    .execute();
}

/** Recent push digests whose delivery is missing (a crash recovery pass). */
export async function listRecentPushDigestsMissingDelivery(
  database: DatabaseExecutor,
  input: { since: Date; limit: number },
): Promise<RecentPushDigestMissingDelivery[]> {
  return await database
    .selectFrom("notification_digests as d")
    .innerJoin(
      "notification_quiet_hours_occurrences as o",
      "o.id",
      "d.occurrence_id",
    )
    .selectAll("d")
    .select("o.user_id as user_id")
    .where("d.channel", "=", "push")
    .where("d.created_at", ">=", input.since)
    .where(
      sql<boolean>`not exists (
        select 1
        from push_deliveries p
        where p.dedupe_key = 'notification-digest:' || d.id::text
      )`,
    )
    .orderBy("d.created_at", "asc")
    .limit(input.limit)
    .execute();
}
