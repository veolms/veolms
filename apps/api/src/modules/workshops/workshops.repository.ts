import type {
  Database,
  DatabaseExecutor,
  LiveSessionState,
  WorkshopResourceJson,
  WorkshopRegistrationTable,
  WorkshopSessionDelivery,
  WorkshopSessionTable,
  WorkshopStatus,
  WorkshopTable,
} from "@veolms/database";
import {
  workshopRegistrantSourceSchema,
  type WorkshopAdminTab,
  type WorkshopRegistrantSource,
} from "@veolms/contracts";
import { sql, type Kysely, type Selectable } from "kysely";

export type WorkshopRow = Selectable<WorkshopTable>;
export type WorkshopSessionRow = Selectable<WorkshopSessionTable>;

/** A workshop with its host, course title and live registration count. */
export interface WorkshopDetailRow extends WorkshopRow {
  host_name: string;
  host_username: string | null;
  host_avatar: string | null;
  course_title: string | null;
  course_slug: string | null;
  registration_count: number;
  /** Without those whose account is closed. */
  open_registration_count: number;
  /** Registrants who pressed Join at least once. */
  joined_count: number;
  declined_count: number;
  /** Registrations that take a seat (free and paid). */
  seats_taken: number;
}

/** The list adds what its cards show about the sessions. */
export interface WorkshopListRow extends WorkshopDetailRow {
  session_count: number;
  next_session_at: Date | null;
  next_session_id?: string | null;
  next_session_ends_at?: Date | null;
  next_session_delivery?: WorkshopSessionDelivery | null;
  first_session_at: Date | null;
  last_session_ends_at: Date | null;
  /** A session's live room is running now. */
  live_now?: boolean;
}

const ADMIN_LIST_LIMIT = 200;

export function withJoins(database: DatabaseExecutor) {
  return database
    .selectFrom("workshops")
    .innerJoin("users as host", "host.id", "workshops.host_user_id")
    .leftJoin("courses", "courses.id", "workshops.course_id")
    .selectAll("workshops")
    .select([
      "host.display_name as host_name",
      "host.username as host_username",
      "host.avatar_data_url as host_avatar",
      "courses.title as course_title",
      "courses.slug as course_slug",
      sql<number>`(
        select count(*)::int from workshop_registrations r
        where r.workshop_id = workshops.id and r.cancelled_at is null
      )`.as("registration_count"),
      sql<number>`(
        select count(*)::int from workshop_registrations r
        join users u on u.id = r.user_id and not u.is_deleted
        where r.workshop_id = workshops.id and r.cancelled_at is null
      )`.as("open_registration_count"),
      sql<number>`(
        select count(*)::int from workshop_registrations r
        where r.workshop_id = workshops.id and r.cancelled_at is null
          and r.source in ('free', 'order')
      )`.as("seats_taken"),
      sql<number>`(
        select count(*)::int from workshop_registrations r
        where r.workshop_id = workshops.id and r.cancelled_at is null
          and cardinality(r.joined_session_ids) > 0
      )`.as("joined_count"),
      sql<number>`(
        select count(*)::int from workshop_registrations r
        join users u on u.id = r.user_id and not u.is_deleted
        where r.workshop_id = workshops.id and r.cancelled_at is null
          and r.declined_at is not null
      )`.as("declined_count"),
    ])
    .where("workshops.deleted_at", "is", null);
}

export async function findWorkshopById(
  database: DatabaseExecutor,
  id: string,
): Promise<WorkshopDetailRow | undefined> {
  return (await withJoins(database)
    .where("workshops.id", "=", id)
    .executeTakeFirst()) as WorkshopDetailRow | undefined;
}

/** Whether a slug is in use by any workshop, deleted ones included (the
 * unique constraint counts them too). */
export async function slugTaken(
  database: DatabaseExecutor,
  slug: string,
  exceptId?: string,
): Promise<boolean> {
  let query = database
    .selectFrom("workshops")
    .select("id")
    .where("slug", "=", slug);
  if (exceptId) query = query.where("id", "!=", exceptId);
  return Boolean(await query.executeTakeFirst());
}

export async function userExists(
  database: DatabaseExecutor,
  userId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("users")
    .select("id")
    .where("id", "=", userId)
    .where("is_deleted", "=", false)
    .executeTakeFirst();
  return Boolean(row);
}

export async function courseExists(
  database: DatabaseExecutor,
  courseId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("courses")
    .select("id")
    .where("id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return Boolean(row);
}

export interface NewWorkshopRow {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  description: string | null;
  cover_media_id: string | null;
  cover_url: string | null;
  host_user_id: string;
  course_id: string | null;
  price_minor: number | null;
  currency: string;
  capacity: number | null;
  resources: WorkshopResourceJson[];
  created_by: string;
}

export async function insertWorkshop(
  database: DatabaseExecutor,
  row: NewWorkshopRow,
): Promise<void> {
  await database
    .insertInto("workshops")
    .values({ ...row, resources: JSON.stringify(row.resources) })
    .execute();
}

export type WorkshopPatch = Partial<
  Pick<
    NewWorkshopRow,
    | "slug"
    | "title"
    | "summary"
    | "description"
    | "cover_media_id"
    | "cover_url"
    | "host_user_id"
    | "course_id"
    | "price_minor"
    | "currency"
    | "capacity"
    | "resources"
  >
> & {
  status?: WorkshopStatus;
  published_at?: Date | null;
  cancelled_at?: Date | null;
  cancel_reason?: string | null;
  deleted_at?: Date | null;
};

export async function updateWorkshop(
  database: DatabaseExecutor,
  id: string,
  patch: WorkshopPatch,
  now: Date,
): Promise<void> {
  const { resources, ...rest } = patch;
  await database
    .updateTable("workshops")
    .set({
      ...rest,
      ...(resources ? { resources: JSON.stringify(resources) } : {}),
      updated_at: now,
    })
    .where("id", "=", id)
    .execute();
}

export async function listSessions(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<WorkshopSessionRow[]> {
  return await database
    .selectFrom("workshop_sessions")
    .selectAll()
    .where("workshop_id", "=", workshopId)
    .orderBy("position", "asc")
    .orderBy("starts_at", "asc")
    .execute();
}

export interface SessionWrite {
  id: string;
  title: string | null;
  starts_at: Date;
  ends_at: Date;
  time_zone: string;
  join_url_encrypted: string | null;
  passcode: string | null;
  delivery: "external" | "live";
  live_seat_cap: number | null;
  live_stream_mode: "low-delay" | "standard";
  live_record: boolean;
}

/**
 * Makes the workshop's sessions exactly `sessions`, in that order: rows
 * with a known id are updated, new ids inserted, and sessions left out are
 * removed.
 */
export async function replaceSessions(
  database: DatabaseExecutor,
  workshopId: string,
  sessions: readonly SessionWrite[],
  now: Date,
): Promise<void> {
  const keep = sessions.map((session) => session.id);
  let removal = database
    .deleteFrom("workshop_sessions")
    .where("workshop_id", "=", workshopId);
  if (keep.length > 0) removal = removal.where("id", "not in", keep);
  await removal.execute();

  for (const [position, session] of sessions.entries()) {
    await database
      .insertInto("workshop_sessions")
      .values({
        id: session.id,
        workshop_id: workshopId,
        position,
        title: session.title,
        starts_at: session.starts_at,
        ends_at: session.ends_at,
        time_zone: session.time_zone,
        join_url_encrypted: session.join_url_encrypted,
        passcode: session.passcode,
        delivery: session.delivery,
        live_seat_cap: session.live_seat_cap,
        live_stream_mode: session.live_stream_mode,
        live_record: session.live_record,
        recording_media_id: null,
        recording_ready_at: null,
      })
      .onConflict((conflict) =>
        conflict.column("id").doUpdateSet({
          position,
          title: session.title,
          starts_at: session.starts_at,
          ends_at: session.ends_at,
          time_zone: session.time_zone,
          join_url_encrypted: session.join_url_encrypted,
          passcode: session.passcode,
          delivery: session.delivery,
          live_seat_cap: session.live_seat_cap,
          live_stream_mode: session.live_stream_mode,
          live_record: session.live_record,
          updated_at: now,
        }),
      )
      .execute();
  }
}

/** Which session ids of this workshop exist (so a patch cannot claim another's). */
export async function listSessionIds(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<Set<string>> {
  const rows = await database
    .selectFrom("workshop_sessions")
    .select("id")
    .where("workshop_id", "=", workshopId)
    .execute();
  return new Set(rows.map((row) => row.id));
}

export async function listAdminWorkshops(
  database: Kysely<Database>,
  input: { tab: WorkshopAdminTab; search?: string | undefined; now: Date },
): Promise<WorkshopListRow[]> {
  const { now } = input;
  const hasFutureSession = sql<boolean>`exists (
    select 1 from workshop_sessions s
    where s.workshop_id = workshops.id and s.ends_at > ${now}
  )`;
  let query = withJoins(database).select([
    sql<number>`(
      select count(*)::int from workshop_sessions s where s.workshop_id = workshops.id
    )`.as("session_count"),
    sql<string | null>`(
      select s.id from workshop_sessions s
      where s.workshop_id = workshops.id and s.ends_at > ${now}
      order by s.starts_at asc limit 1
    )`.as("next_session_id"),
    sql<boolean>`exists (
      select 1 from workshop_sessions s
      where s.workshop_id = workshops.id and s.live_state = 'live'
    )`.as("live_now"),
    sql<Date | null>`(
      select min(s.starts_at) from workshop_sessions s
      where s.workshop_id = workshops.id and s.ends_at > ${now}
    )`.as("next_session_at"),
    sql<Date | null>`(
      select min(s.starts_at) from workshop_sessions s where s.workshop_id = workshops.id
    )`.as("first_session_at"),
    sql<Date | null>`(
      select max(s.ends_at) from workshop_sessions s where s.workshop_id = workshops.id
    )`.as("last_session_ends_at"),
  ]);

  query =
    input.tab === "meetings"
      ? query.where("workshops.kind", "=", "meeting")
      : query.where("workshops.kind", "=", "workshop");
  switch (input.tab) {
    case "meetings":
      // Running and coming up first, then the most recent ones.
      query = query
        .where("workshops.status", "=", "published")
        .orderBy(sql`next_session_at asc nulls last`)
        .orderBy(sql`last_session_ends_at`, "desc");
      break;
    case "drafts":
      query = query
        .where("workshops.status", "=", "draft")
        .orderBy("workshops.updated_at", "desc");
      break;
    case "cancelled":
      query = query
        .where("workshops.status", "=", "cancelled")
        .orderBy("workshops.updated_at", "desc");
      break;
    case "past":
      query = query
        .where("workshops.status", "=", "published")
        .where(sql<boolean>`not ${hasFutureSession}`)
        .orderBy(sql`last_session_ends_at`, "desc");
      break;
    case "upcoming":
    default:
      query = query
        .where("workshops.status", "=", "published")
        .where(hasFutureSession)
        .orderBy(sql`next_session_at`, "asc");
      break;
  }
  if (input.search) {
    query = query.where("workshops.title", "ilike", `%${input.search}%`);
  }
  return (await query.limit(ADMIN_LIST_LIMIT).execute()) as WorkshopListRow[];
}

export async function countAdminTabs(
  database: Kysely<Database>,
  now: Date,
): Promise<{
  upcoming: number;
  past: number;
  drafts: number;
  cancelled: number;
  meetings: number;
}> {
  const row = await database
    .selectFrom("workshops")
    .select([
      sql<number>`count(*) filter (
        where status = 'published' and exists (
          select 1 from workshop_sessions s
          where s.workshop_id = workshops.id and s.ends_at > ${now}
        )
      )::int`.as("upcoming"),
      sql<number>`count(*) filter (
        where status = 'published' and not exists (
          select 1 from workshop_sessions s
          where s.workshop_id = workshops.id and s.ends_at > ${now}
        )
      )::int`.as("past"),
      sql<number>`count(*) filter (where status = 'draft')::int`.as("drafts"),
      sql<number>`count(*) filter (where status = 'cancelled')::int`.as(
        "cancelled",
      ),
    ])
    .where("deleted_at", "is", null)
    .where("kind", "=", "workshop")
    .executeTakeFirstOrThrow();
  const meetings = await database
    .selectFrom("workshops")
    .select(sql<number>`count(*)::int`.as("count"))
    .where("deleted_at", "is", null)
    .where("kind", "=", "meeting")
    .where("status", "=", "published")
    .executeTakeFirstOrThrow();
  return {
    upcoming: Number(row.upcoming),
    past: Number(row.past),
    drafts: Number(row.drafts),
    cancelled: Number(row.cancelled),
    meetings: Number(meetings.count),
  };
}

// --- Step 2: learners ---

const listAggregates = (now: Date) => [
  sql<string | null>`(
    select s.id from workshop_sessions s
    where s.workshop_id = workshops.id and s.ends_at > ${now}
    order by s.starts_at asc, s.id asc limit 1
  )`.as("next_session_id"),
  sql<Date | null>`(
    select s.ends_at from workshop_sessions s
    where s.workshop_id = workshops.id and s.ends_at > ${now}
    order by s.starts_at asc, s.id asc limit 1
  )`.as("next_session_ends_at"),
  sql<WorkshopSessionDelivery | null>`(
    select s.delivery from workshop_sessions s
    where s.workshop_id = workshops.id and s.ends_at > ${now}
    order by s.starts_at asc, s.id asc limit 1
  )`.as("next_session_delivery"),
  sql<number>`(
    select count(*)::int from workshop_sessions s where s.workshop_id = workshops.id
  )`.as("session_count"),
  sql<Date | null>`(
    select min(s.starts_at) from workshop_sessions s
    where s.workshop_id = workshops.id and s.ends_at > ${now}
  )`.as("next_session_at"),
  sql<Date | null>`(
    select min(s.starts_at) from workshop_sessions s where s.workshop_id = workshops.id
  )`.as("first_session_at"),
  sql<Date | null>`(
    select max(s.ends_at) from workshop_sessions s where s.workshop_id = workshops.id
  )`.as("last_session_ends_at"),
];

/** Every published workshop, the ones with a session still to come first. */
export async function listPublicWorkshops(
  database: Kysely<Database>,
  now: Date,
): Promise<WorkshopListRow[]> {
  return (await withJoins(database)
    .select(listAggregates(now))
    .where("workshops.status", "=", "published")
    .where("workshops.kind", "=", "workshop")
    .orderBy(sql`next_session_at`, "asc")
    .orderBy(sql`last_session_ends_at`, "desc")
    .limit(ADMIN_LIST_LIMIT)
    .execute()) as WorkshopListRow[];
}

/**
 * The meetings a person hosts or is invited to (published), the ones still
 * to come first.
 */
export async function listMyMeetings(
  database: Kysely<Database>,
  userId: string,
  now: Date,
): Promise<WorkshopListRow[]> {
  return (await withJoins(database)
    .select(listAggregates(now))
    .where("workshops.status", "=", "published")
    .where("workshops.kind", "=", "meeting")
    .where((eb) =>
      eb.or([
        eb("workshops.host_user_id", "=", userId),
        eb.exists(
          eb
            .selectFrom("workshop_registrations as r")
            .select("r.id")
            .whereRef("r.workshop_id", "=", "workshops.id")
            .where("r.user_id", "=", userId)
            .where("r.cancelled_at", "is", null),
        ),
      ]),
    )
    .orderBy(sql`next_session_at`, "asc")
    .orderBy(sql`last_session_ends_at`, "desc")
    .limit(ADMIN_LIST_LIMIT)
    .execute()) as WorkshopListRow[];
}

/** A published or cancelled workshop by its address; drafts are nobody's. */
export async function findPublicBySlug(
  database: Kysely<Database>,
  slug: string,
  now: Date,
): Promise<WorkshopListRow | undefined> {
  return (await withJoins(database)
    .select(listAggregates(now))
    .where("workshops.slug", "=", slug)
    .where("workshops.status", "in", ["published", "cancelled"])
    .executeTakeFirst()) as WorkshopListRow | undefined;
}

export async function findPublicById(
  database: Kysely<Database>,
  workshopId: string,
  now: Date,
): Promise<WorkshopListRow | undefined> {
  return (await withJoins(database)
    .select(listAggregates(now))
    .where("workshops.id", "=", workshopId)
    .where("workshops.status", "in", ["published", "cancelled"])
    .executeTakeFirst()) as WorkshopListRow | undefined;
}

export type WorkshopRegistrationRow = Selectable<WorkshopRegistrationTable>;

export async function findRegistration(
  database: DatabaseExecutor,
  workshopId: string,
  userId: string,
): Promise<WorkshopRegistrationRow | undefined> {
  return await database
    .selectFrom("workshop_registrations")
    .selectAll()
    .where("workshop_id", "=", workshopId)
    .where("user_id", "=", userId)
    .executeTakeFirst();
}

/** Locks the workshop row for the rest of the transaction; its status now. */
export async function lockWorkshop(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<WorkshopRow["status"] | undefined> {
  const row = await database
    .selectFrom("workshops")
    .select("status")
    .where("id", "=", workshopId)
    .forUpdate()
    .executeTakeFirst();
  return row?.status;
}

export async function isCancelledMeeting(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("workshops")
    .select("id")
    .where("id", "=", workshopId)
    .where("kind", "=", "meeting")
    .where("status", "=", "cancelled")
    .executeTakeFirst();
  return row !== undefined;
}

/** Sessions of cancelled meetings whose room still runs. */
export async function listCancelledMeetingRooms(
  database: DatabaseExecutor,
): Promise<string[]> {
  const rows = await database
    .selectFrom("workshop_sessions as s")
    .innerJoin("workshops as w", "w.id", "s.workshop_id")
    .select("s.id")
    .where("s.live_state", "=", "live")
    .where("w.kind", "=", "meeting")
    .where("w.status", "=", "cancelled")
    .execute();
  return rows.map((row) => row.id);
}

export async function countActiveRegistrations(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<number> {
  const row = await database
    .selectFrom("workshop_registrations")
    .select((eb) => eb.fn.count<number>("id").as("total"))
    .where("workshop_id", "=", workshopId)
    .where("cancelled_at", "is", null)
    .where("source", "in", ["free", "order"])
    .executeTakeFirst();
  return Number(row?.total ?? 0);
}

/**
 * Registers, or re-activates a cancelled registration. The unique key on
 * (workshop, user) makes a repeat a no-op; the caller reads the row back.
 */
export async function upsertRegistration(
  database: DatabaseExecutor,
  input: {
    id: string;
    workshopId: string;
    userId: string;
    source: "free" | "order" | "admin" | "course";
    orderId: string | null;
    now: Date;
  },
): Promise<WorkshopRegistrationRow> {
  return await database
    .insertInto("workshop_registrations")
    .values({
      id: input.id,
      workshop_id: input.workshopId,
      user_id: input.userId,
      source: input.source,
      order_id: input.orderId,
      registered_at: input.now,
      cancelled_at: null,
    })
    .onConflict((conflict) =>
      conflict.columns(["workshop_id", "user_id"]).doUpdateSet({
        cancelled_at: null,
        registered_at: input.now,
        source: input.source,
        order_id: input.orderId,
      }),
    )
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function cancelRegistration(
  database: DatabaseExecutor,
  workshopId: string,
  userId: string,
  now: Date,
): Promise<void> {
  await database
    .updateTable("workshop_registrations")
    .set({ cancelled_at: now })
    .where("workshop_id", "=", workshopId)
    .where("user_id", "=", userId)
    .where("cancelled_at", "is", null)
    .execute();
}

// --- Step 3: reminders and joining ---

/** Everyone with an active registration, for a reminder's fan-out. */
export async function listActiveRegistrantUserIds(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<string[]> {
  const rows = await database
    .selectFrom("workshop_registrations")
    .select("user_id")
    .where("workshop_id", "=", workshopId)
    .where("cancelled_at", "is", null)
    .execute();
  return rows.map((row) => row.user_id);
}

export async function findSession(
  database: DatabaseExecutor,
  workshopId: string,
  sessionId: string,
): Promise<WorkshopSessionRow | undefined> {
  return await database
    .selectFrom("workshop_sessions")
    .selectAll()
    .where("workshop_id", "=", workshopId)
    .where("id", "=", sessionId)
    .executeTakeFirst();
}

/** Remembers that this learner clicked Join on a session (once per session). */
export async function recordJoin(
  database: DatabaseExecutor,
  workshopId: string,
  userId: string,
  sessionId: string,
): Promise<void> {
  await database
    .updateTable("workshop_registrations")
    .set({
      joined_session_ids: sql`(
        select array_agg(distinct x) from unnest(
          array_append(joined_session_ids, ${sessionId}::uuid)
        ) as x
      )`,
    })
    .where("workshop_id", "=", workshopId)
    .where("user_id", "=", userId)
    .where("cancelled_at", "is", null)
    .execute();
}

// --- Step 4: recordings ---

/** Points a session at its recording (or clears it); readiness starts over. */
export async function setSessionRecording(
  database: DatabaseExecutor,
  sessionId: string,
  mediaId: string | null,
  readyAt: Date | null,
  now: Date,
  /** The course lesson it was published as; undefined keeps the current one. */
  lessonId?: string | null,
): Promise<void> {
  await database
    .updateTable("workshop_sessions")
    .set({
      recording_media_id: mediaId,
      recording_ready_at: mediaId ? readyAt : null,
      ...(lessonId !== undefined ? { recording_lesson_id: lessonId } : {}),
      updated_at: now,
    })
    .where("id", "=", sessionId)
    .execute();
}

export interface SessionAwaitingRecordingRow {
  session_id: string;
  session_title: string | null;
  recording_media_id: string;
  workshop_id: string;
  slug: string;
  title: string;
  status: string;
  recording_lesson_id: string | null;
  course_slug: string | null;
}

/** Sessions whose recording is attached but not yet known to be ready. */
export async function listSessionsAwaitingRecording(
  database: DatabaseExecutor,
): Promise<SessionAwaitingRecordingRow[]> {
  const rows = await database
    .selectFrom("workshop_sessions as s")
    .innerJoin("workshops as w", "w.id", "s.workshop_id")
    .leftJoin("courses as c", "c.id", "w.course_id")
    .select([
      "s.id as session_id",
      "s.title as session_title",
      "s.recording_media_id",
      "s.recording_lesson_id",
      "c.slug as course_slug",
      "w.id as workshop_id",
      "w.slug",
      "w.title",
      "w.status",
    ])
    .where("s.recording_media_id", "is not", null)
    .where("s.recording_ready_at", "is", null)
    .where("w.deleted_at", "is", null)
    .limit(200)
    .execute();
  return rows as SessionAwaitingRecordingRow[];
}

/** Marks the recording ready if it is still the same one; true when it was. */
export async function markRecordingReady(
  database: DatabaseExecutor,
  sessionId: string,
  mediaId: string,
  now: Date,
): Promise<boolean> {
  const result = await database
    .updateTable("workshop_sessions")
    .set({ recording_ready_at: now, updated_at: now })
    .where("id", "=", sessionId)
    .where("recording_media_id", "=", mediaId)
    .where("recording_ready_at", "is", null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

// --- Step 5: paid registration ---

/** Published or cancelled workshops by id, with the list aggregates. */
export async function listPublicByIds(
  database: DatabaseExecutor,
  workshopIds: readonly string[],
  now: Date,
): Promise<WorkshopListRow[]> {
  if (workshopIds.length === 0) return [];
  return (await withJoins(database)
    .select(listAggregates(now))
    .where("workshops.id", "in", [...workshopIds])
    .where("workshops.status", "in", ["published", "cancelled"])
    .execute()) as WorkshopListRow[];
}

export async function cancelRegistrationsByOrder(
  database: DatabaseExecutor,
  orderId: string,
  workshopId: string | null,
  now: Date,
): Promise<void> {
  let query = database
    .updateTable("workshop_registrations")
    .set({ cancelled_at: now })
    .where("order_id", "=", orderId)
    .where("cancelled_at", "is", null);
  if (workshopId) query = query.where("workshop_id", "=", workshopId);
  await query.execute();
}

/** Registrations that came from a paid order and still stand. */
export async function listPaidRegistrations(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<{ user_id: string; order_id: string }[]> {
  const rows = await database
    .selectFrom("workshop_registrations")
    .select(["user_id", "order_id"])
    .where("workshop_id", "=", workshopId)
    .where("source", "=", "order")
    .where("order_id", "is not", null)
    .where("cancelled_at", "is", null)
    .execute();
  return rows.filter((row): row is { user_id: string; order_id: string } =>
    Boolean(row.order_id),
  );
}

// --- Step 6: registrants and the home card ---

export interface WorkshopRegistrantRow {
  registration_id: string;
  user_id: string;
  display_name: string;
  username: string | null;
  email: string | null;
  avatar_data_url: string | null;
  source: "free" | "order" | "admin";
  order_id: string | null;
  registered_at: Date;
  joined_session_ids: string[];
  declined_at?: Date | null;
}

/** Active registrants with who they are, newest first. */
export async function listRegistrants(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<WorkshopRegistrantRow[]> {
  return (await database
    .selectFrom("workshop_registrations as r")
    .innerJoin("users", "users.id", "r.user_id")
    .select([
      "r.id as registration_id",
      "r.user_id",
      "users.display_name",
      "users.username",
      "users.email",
      "users.avatar_data_url",
      "r.source",
      "r.order_id",
      "r.registered_at",
      "r.joined_session_ids",
    ])
    .where("r.workshop_id", "=", workshopId)
    .where("r.cancelled_at", "is", null)
    .where("users.is_deleted", "=", false)
    .orderBy("r.registered_at", "desc")
    .execute()) as WorkshopRegistrantRow[];
}

export async function findUserIdByEmail(
  database: DatabaseExecutor,
  email: string,
): Promise<string | undefined> {
  const row = await database
    .selectFrom("users")
    .select("id")
    .where(sql`lower(email)`, "=", email.trim().toLowerCase())
    .where("is_deleted", "=", false)
    .executeTakeFirst();
  return row?.id;
}

export interface HomeSessionRow {
  workshop_id: string;
  slug: string;
  title: string;
  cover_url: string | null;
  price_minor: number | null;
  currency: string;
  session_id: string;
  starts_at: Date;
  ends_at: Date;
  time_zone: string;
  delivery: WorkshopSessionDelivery;
  live_state: LiveSessionState;
  host_name: string;
  host_avatar: string | null;
  kind: "workshop" | "meeting";
}

const homeSessionColumns = [
  "w.id as workshop_id",
  "w.slug",
  "w.title",
  "w.cover_url",
  "w.price_minor",
  "w.currency",
  "s.id as session_id",
  "s.starts_at",
  "s.ends_at",
  "s.time_zone",
  "s.delivery",
  "s.live_state",
  "host.display_name as host_name",
  "host.avatar_data_url as host_avatar",
  "w.kind",
] as const;

/**
 * Each workshop's next session that is not over, for the learner's home:
 * of their workshops (registered, or of one of their courses) when
 * `mine`, else of open workshops (no course). A class in our own room the
 * host already ended counts as over even before its end time.
 */
export async function listHomeSessions(
  database: DatabaseExecutor,
  input: {
    userId: string;
    now: Date;
    courseIds: readonly string[];
    mine: boolean;
    limit: number;
  },
): Promise<HomeSessionRow[]> {
  const { userId, now, courseIds } = input;
  const rows = (await database
    .selectFrom("workshop_sessions as s")
    .innerJoin("workshops as w", "w.id", "s.workshop_id")
    .innerJoin("users as host", "host.id", "w.host_user_id")
    .distinctOn("w.id")
    .select(homeSessionColumns)
    .where((eb) =>
      input.mine
        ? eb.or([
            // What they host: their meetings and classes.
            eb("w.host_user_id", "=", userId),
            eb.exists(
              eb
                .selectFrom("workshop_registrations as r")
                .select("r.id")
                .whereRef("r.workshop_id", "=", "w.id")
                .where("r.user_id", "=", userId)
                .where("r.cancelled_at", "is", null),
            ),
            ...(courseIds.length > 0
              ? [eb("w.course_id", "in", [...courseIds])]
              : []),
          ])
        : eb.and([
            eb("w.course_id", "is", null),
            eb("w.kind", "=", "workshop"),
          ]),
    )
    .where("w.status", "=", "published")
    .where("w.deleted_at", "is", null)
    .where("s.ends_at", ">", now)
    .where((eb) =>
      eb.or([
        eb("s.delivery", "!=", "live"),
        eb("s.live_state", "!=", "ended"),
      ]),
    )
    .orderBy("w.id")
    .orderBy("s.starts_at", "asc")
    .execute()) as HomeSessionRow[];
  return rows
    .sort((a, b) => a.starts_at.getTime() - b.starts_at.getTime())
    .slice(0, input.limit);
}

// --- Course learners and announcements ---

export async function findWorkshopCourseId(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<string | null> {
  const row = await database
    .selectFrom("workshops")
    .select("course_id")
    .where("id", "=", workshopId)
    .executeTakeFirst();
  return row?.course_id ?? null;
}

export async function listAllLearnerUserIds(
  database: DatabaseExecutor,
): Promise<string[]> {
  const rows = await sql<{ id: string }>`
    select u.id from users u
    where u.is_deleted = false and u.email is not null
  `.execute(database);
  return rows.rows.map((row) => row.id);
}

// --- Audience and "I'm not going" ---

export async function setDeclined(
  database: DatabaseExecutor,
  workshopId: string,
  userId: string,
  declinedAt: Date | null,
): Promise<void> {
  await database
    .updateTable("workshop_registrations")
    .set({ declined_at: declinedAt })
    .where("workshop_id", "=", workshopId)
    .where("user_id", "=", userId)
    .execute();
}

export async function listDeclinedUserIds(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<string[]> {
  const rows = await database
    .selectFrom("workshop_registrations")
    .select("user_id")
    .where("workshop_id", "=", workshopId)
    .where("declined_at", "is not", null)
    .execute();
  return rows.map((row) => row.user_id);
}

export async function findWorkshopAudienceInfo(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<
  | {
      course_id: string | null;
      price_minor: number | null;
      kind: "workshop" | "meeting";
    }
  | undefined
> {
  return await database
    .selectFrom("workshops")
    .select(["course_id", "price_minor", "kind"])
    .where("id", "=", workshopId)
    .executeTakeFirst();
}

// --- Staff list counts ---

export async function countAllLearners(
  database: DatabaseExecutor,
): Promise<number> {
  const row = await sql<{ total: number }>`
    select count(*)::int as total from users u
    where u.is_deleted = false and u.email is not null
  `.execute(database);
  return Number(row.rows[0]?.total ?? 0);
}

/** Active learners of each course, in one query. */
export async function countCourseLearners(
  database: DatabaseExecutor,
  courseIds: readonly string[],
  now: Date,
): Promise<Map<string, number>> {
  if (courseIds.length === 0) return new Map();
  const rows = await database
    .selectFrom("enrollments")
    .innerJoin("users", "users.id", "enrollments.user_id")
    .where("users.is_deleted", "=", false)
    .select(["course_id", (eb) => eb.fn.countAll<number>().as("total")])
    .where("course_id", "in", [...courseIds])
    .where("status", "=", "active")
    .where((eb) =>
      eb.or([
        eb("access_expires_at", "is", null),
        eb("access_expires_at", ">", now),
      ]),
    )
    .groupBy("course_id")
    .execute();
  return new Map(rows.map((row) => [row.course_id, Number(row.total)]));
}

/** People registered for a course's workshop who are not in that course. */
export async function countGuestsOutsideCourse(
  database: DatabaseExecutor,
  workshopIds: readonly string[],
  now: Date,
): Promise<Map<string, number>> {
  if (workshopIds.length === 0) return new Map();
  const rows = await database
    .selectFrom("workshop_registrations as r")
    .innerJoin("workshops as w", "w.id", "r.workshop_id")
    .innerJoin("users as u", "u.id", "r.user_id")
    .where("u.is_deleted", "=", false)
    .select(["r.workshop_id", (eb) => eb.fn.countAll<number>().as("total")])
    .where("r.workshop_id", "in", [...workshopIds])
    .where("r.cancelled_at", "is", null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("enrollments as e")
            .select("e.id")
            .whereRef("e.course_id", "=", "w.course_id")
            .whereRef("e.user_id", "=", "r.user_id")
            .where("e.status", "=", "active")
            .where((inner) =>
              inner.or([
                inner("e.access_expires_at", "is", null),
                inner("e.access_expires_at", ">", now),
              ]),
            ),
        ),
      ),
    )
    .groupBy("r.workshop_id")
    .execute();
  return new Map(rows.map((row) => [row.workshop_id, Number(row.total)]));
}

export interface RegistrantsFilter {
  search?: string;
  /** Only who came in one of these ways; none given is everybody. */
  sources?: readonly WorkshopRegistrantSource[];
  /** Everybody but those. */
  exceptSources?: boolean;
  /** The search does not look in emails: a hit would give one away. */
  withoutEmails?: boolean;
}

/**
 * One page of the attendance list, with the total for the pager and how many
 * came in each way (within the search, whichever ways are chosen).
 */
export async function listRegistrantsPage(
  database: DatabaseExecutor,
  workshopId: string,
  options: RegistrantsFilter & { offset: number; limit: number },
): Promise<{
  rows: WorkshopRegistrantRow[];
  total: number;
  sources: Record<WorkshopRegistrantSource, number>;
}> {
  let base = database
    .selectFrom("workshop_registrations as r")
    .innerJoin("users", "users.id", "r.user_id")
    .where("r.workshop_id", "=", workshopId)
    .where("r.cancelled_at", "is", null)
    .where("users.is_deleted", "=", false);
  if (options.search) {
    // %, _ and the escape character itself are matched literally.
    const escape = String.fromCharCode(92);
    const term = `%${[...options.search]
      .map((char) => (("%_" + escape).includes(char) ? escape + char : char))
      .join("")}%`;
    base = base.where((eb) =>
      eb.or([
        eb("users.display_name", "ilike", term),
        ...(options.withoutEmails ? [] : [eb("users.email", "ilike", term)]),
        eb("users.username", "ilike", term),
      ]),
    );
  }
  const chosen = options.sources ?? [];
  const listed =
    chosen.length > 0
      ? base.where("r.source", options.exceptSources ? "not in" : "in", chosen)
      : base;
  const [rows, counted] = await Promise.all([
    listed
      .select([
        "r.id as registration_id",
        "r.user_id",
        "users.display_name",
        "users.username",
        "users.email",
        "users.avatar_data_url",
        "r.source",
        "r.order_id",
        "r.registered_at",
        "r.joined_session_ids",
        "r.declined_at",
      ])
      .orderBy("r.registered_at", "desc")
      // An imported list has one time for all: no page may repeat or miss one.
      .orderBy("r.id")
      .offset(options.offset)
      .limit(options.limit)
      .execute(),
    base
      .select((eb) => ["r.source", eb.fn.countAll<number>().as("total")])
      .groupBy("r.source")
      .execute(),
  ]);
  const sources = { free: 0, order: 0, admin: 0, course: 0 };
  for (const { source, total } of counted) sources[source] = Number(total);
  const isListed = (source: WorkshopRegistrantSource) =>
    chosen.length === 0 ||
    chosen.includes(source) !== Boolean(options.exceptSources);
  return {
    rows: rows as WorkshopRegistrantRow[],
    total: workshopRegistrantSourceSchema.options.reduce(
      (sum, source) => sum + (isListed(source) ? sources[source] : 0),
      0,
    ),
    sources,
  };
}

// --- Meetings ---

/** People with an account whose name, username or email matches. */
export async function searchPeople(
  database: DatabaseExecutor,
  search: string,
  limit: number,
): Promise<
  {
    id: string;
    display_name: string | null;
    username: string | null;
    email: string | null;
    avatar_data_url: string | null;
  }[]
> {
  const pattern = `%${search.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
  return await database
    .selectFrom("users")
    .select(["id", "display_name", "username", "email", "avatar_data_url"])
    .where("is_deleted", "=", false)
    .where((eb) =>
      eb.or([
        eb("display_name", "ilike", pattern),
        eb("username", "ilike", pattern),
        eb("email", "ilike", pattern),
      ]),
    )
    .orderBy("display_name", "asc")
    .limit(limit)
    .execute();
}

/** Accounts among these ids that exist and are not deleted. */
export async function listExistingUserIds(
  database: DatabaseExecutor,
  userIds: readonly string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await database
    .selectFrom("users")
    .select("id")
    .where("id", "in", [...userIds])
    .where("is_deleted", "=", false)
    .execute();
  return rows.map((row) => row.id);
}

/** Everyone invited to a meeting (active registrations), by name. */
export async function listMeetingInvitees(
  database: DatabaseExecutor,
  workshopId: string,
): Promise<
  {
    user_id: string;
    display_name: string | null;
    avatar_data_url: string | null;
    email: string | null;
    declined_at: Date | null;
  }[]
> {
  return await database
    .selectFrom("workshop_registrations as r")
    .innerJoin("users as u", "u.id", "r.user_id")
    .select([
      "r.user_id",
      "u.display_name",
      "u.avatar_data_url",
      "u.email",
      "r.declined_at",
    ])
    .where("r.workshop_id", "=", workshopId)
    .where("r.cancelled_at", "is", null)
    .where("u.is_deleted", "=", false)
    .orderBy("r.registered_at", "asc")
    // Guests invited together share the time: keep them in one order.
    .orderBy("u.display_name", "asc")
    .orderBy("r.user_id", "asc")
    .execute();
}

export async function setMeetingFields(
  database: DatabaseExecutor,
  workshopId: string,
  fields: { kind?: "workshop" | "meeting"; link_access?: "invited" | "anyone" },
): Promise<void> {
  await database
    .updateTable("workshops")
    .set(fields)
    .where("id", "=", workshopId)
    .execute();
}

// --- Calendar consent ---

export async function findCalendarConsent(
  database: DatabaseExecutor,
  userId: string,
): Promise<boolean | null> {
  const row = await database
    .selectFrom("users")
    .select("calendar_invites")
    .where("id", "=", userId)
    .executeTakeFirst();
  return row?.calendar_invites ?? null;
}

export async function setCalendarConsent(
  database: DatabaseExecutor,
  userId: string,
  autoAdd: boolean,
): Promise<void> {
  await database
    .updateTable("users")
    .set({ calendar_invites: autoAdd })
    .where("id", "=", userId)
    .execute();
}

/** Which of these pictures a workshop's cover uses. */
export async function findMediaIdsUsedAsWorkshopCover(
  database: DatabaseExecutor,
  mediaIds: string[],
) {
  // A cover can also be given by its address alone, without its id.
  const pictureInUrl = sql<
    string | null
  >`substring(cover_url from '/thumbnails/([^/]+)/')`;
  const rows = await database
    .selectFrom("workshops")
    .select(["cover_media_id", pictureInUrl.as("url_media_id")])
    .where((eb) =>
      eb.or([
        eb("cover_media_id", "in", mediaIds),
        eb(pictureInUrl, "in", mediaIds),
      ]),
    )
    .where("deleted_at", "is", null)
    .execute();
  return rows.flatMap((row) => [row.cover_media_id, row.url_media_id]);
}
