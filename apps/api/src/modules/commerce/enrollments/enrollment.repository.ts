import { sql } from "kysely";
import type { EnrollmentStatus, EnrollmentSource } from "@veolms/database";
import type { Executor } from "../shared/repository.types.ts";
import {
  recordStartedAccess,
  startedAccess,
} from "../../outgoing-webhooks/index.ts";

export interface EnrollmentAnalyticsFilters {
  courseId?: string | string[];
  from?: Date;
  to?: Date;
}

/**
 * Recent enrollments. `creatorId` limits the list to that creator's courses
 * — non-admin staff only ever see enrollments in courses they own.
 *
 * The learner's average progress is a correlated subquery rather than a
 * joined aggregate, so it is computed for the returned rows only instead of
 * grouping every enrollment before the limit applies.
 */
export async function listAcademyEnrollments(
  database: Executor,
  limit: number,
  creatorId?: string,
) {
  let query = database
    .selectFrom("enrollments as e")
    .innerJoin("users as u", "u.id", "e.user_id")
    .innerJoin("courses as c", "c.id", "e.course_id")
    .select([
      "e.id as enrollment_id",
      "e.created_at as enrolled_at",
      "u.id as student_id",
      "u.username as student_username",
      "u.display_name as student_display_name",
      "u.avatar_data_url as student_avatar_data_url",
      "c.title as course_title",
    ])
    .select((eb) =>
      eb
        .selectFrom("learning_progress as lp")
        .select(
          sql<number | null>`avg(lp.progress_percent)`.as(
            "average_progress_percent",
          ),
        )
        .whereRef("lp.user_id", "=", "e.user_id")
        .whereRef("lp.course_id", "=", "e.course_id")
        .as("average_progress_percent"),
    )
    .where("u.is_deleted", "=", false)
    .where("c.deleted_at", "is", null);

  if (creatorId) {
    query = query.where("c.creator_id", "=", creatorId);
  }

  return await query
    .orderBy("e.created_at", "desc")
    .orderBy("e.id", "desc")
    .limit(limit)
    .execute();
}

/**
 * A learner's active, unexpired enrollments in published courses, with the
 * course details and durable progress the learner's home needs.
 */
export async function listEnrolledCoursesForUser(
  database: Executor,
  userId: string,
  now = new Date(),
) {
  // A learner holding part of a course (a link that opens some of its
  // sections) is measured against those sections only.
  const inScope = (sectionColumn: string) =>
    sql<boolean>`(
      coalesce(g.source, '') not in ('linked_course', 'emi')
      or g.section_ids is null
      or ${sql.ref(sectionColumn)} = any(g.section_ids)
    )`;
  return await database
    .selectFrom("enrollments as e")
    .innerJoin("courses as c", "c.id", "e.course_id")
    .leftJoin("access_grants as g", (join) =>
      join
        .onRef("g.course_id", "=", "e.course_id")
        .on("g.user_id", "=", userId),
    )
    .select([
      "c.id as course_id",
      "c.creator_id as course_creator_id",
      "c.slug as course_slug",
      "c.title as course_title",
      "c.thumbnail_media_id as course_thumbnail_media_id",
      "e.created_at as enrolled_at",
      "e.access_expires_at as access_expires_at",
    ])
    // Aggregate durable learner progress for the published lessons in this
    // course. The old learning_space_sessions table was removed when
    // progress moved to learning_progress.
    .select((eb) =>
      eb
        .selectFrom("course_lessons as progress_lesson")
        .leftJoin("learning_progress as lp", (join) =>
          join
            .onRef("lp.lesson_id", "=", "progress_lesson.id")
            .onRef("lp.course_id", "=", "progress_lesson.course_id")
            .on("lp.user_id", "=", userId),
        )
        .select(
          sql<number>`coalesce(avg(coalesce(lp.progress_percent, 0)), 0)`.as(
            "progress_percent",
          ),
        )
        .whereRef("progress_lesson.course_id", "=", "c.id")
        .where("progress_lesson.is_published", "=", true)
        .where("progress_lesson.deleted_at", "is", null)
        .where(inScope("progress_lesson.section_id"))
        .as("progress_percent"),
    )
    .select((eb) =>
      eb
        .selectFrom("learning_progress as lp")
        .innerJoin(
          "course_lessons as progress_lesson",
          "progress_lesson.id",
          "lp.lesson_id",
        )
        .select((sub) => sub.fn.max("lp.updated_at").as("last_accessed_at"))
        .whereRef("lp.course_id", "=", "c.id")
        .where("lp.user_id", "=", userId)
        .where("progress_lesson.is_published", "=", true)
        .where("progress_lesson.deleted_at", "is", null)
        .as("last_accessed_at"),
    )
    // Subquery counts for sections
    .select((eb) =>
      eb
        .selectFrom("course_sections as cs")
        .select((sub) => sub.fn.count("cs.id").as("cnt"))
        .whereRef("cs.course_id", "=", "c.id")
        .where("cs.deleted_at", "is", null)
        .where(inScope("cs.id"))
        .as("total_sections"),
    )
    // Subquery counts for lessons
    .select((eb) =>
      eb
        .selectFrom("course_lessons as cl")
        .select((sub) => sub.fn.count("cl.id").as("cnt"))
        .whereRef("cl.course_id", "=", "c.id")
        .where("cl.is_published", "=", true)
        .where("cl.deleted_at", "is", null)
        .where(inScope("cl.section_id"))
        .as("total_lessons"),
    )
    // Subquery sum for total duration
    .select((eb) =>
      eb
        .selectFrom("course_lessons as cl2")
        .leftJoin(
          "media_assets as lesson_media",
          "lesson_media.id",
          "cl2.content_media_id",
        )
        .select((sub) =>
          sub.fn
            .coalesce(
              sub.fn.sum("lesson_media.duration_seconds"),
              sql<number>`0`,
            )
            .as("dur"),
        )
        .whereRef("cl2.course_id", "=", "c.id")
        .where("cl2.is_published", "=", true)
        .where("cl2.deleted_at", "is", null)
        .where(inScope("cl2.section_id"))
        .as("total_duration_seconds"),
    )
    .where("e.user_id", "=", userId)
    // Excludes revoked, suspended and expired enrollments.
    .where("e.status", "=", "active")
    .where((eb) =>
      eb.or([
        eb("e.access_expires_at", "is", null),
        eb("e.access_expires_at", ">", now),
      ]),
    )
    // A learner keeps a course that was archived after they got it; a draft
    // stays out of the student view. So does an unlisted course: what it
    // unlocks is the course they see.
    .where("c.status", "in", ["published", "archived"])
    .where("c.unlisted", "=", false)
    .where("c.deleted_at", "is", null)
    // The admin's course order first, then the newest enrollment.
    .orderBy("c.sort_position", (order) => order.asc().nullsLast())
    .orderBy("e.created_at", "desc")
    .execute();
}

function toCourseIdList(courseId: string | string[] | undefined): string[] {
  if (!courseId) return [];
  return Array.isArray(courseId) ? courseId : [courseId];
}

/**
 * The learner's enrollments whose access period ran out. Refunded, revoked
 * and suspended ones are not among them, nor is a linked course that closed
 * before its end date (its parent was refunded).
 */
export async function listEndedCoursesForUser(
  database: Executor,
  userId: string,
  now: Date,
) {
  return await database
    .selectFrom("enrollments as e")
    .innerJoin("courses as c", "c.id", "e.course_id")
    .select(["e.course_id", "e.access_expires_at"])
    .where("e.user_id", "=", userId)
    .where("e.access_expires_at", "<=", now)
    .where((eb) =>
      eb.or([
        eb("e.status", "=", "active"),
        eb.and([
          eb("e.status", "=", "expired"),
          eb("e.updated_at", ">=", eb.ref("e.access_expires_at")),
        ]),
      ]),
    )
    .where("c.status", "=", "published")
    .where("c.unlisted", "=", false)
    .where("c.deleted_at", "is", null)
    .execute();
}

/** One learner's enrollment in one course, whatever its status. */
export async function findEnrollment(
  database: Executor,
  userId: string,
  courseId: string,
) {
  return await database
    .selectFrom("enrollments")
    .selectAll()
    .where("user_id", "=", userId)
    .where("course_id", "=", courseId)
    .executeTakeFirst();
}

export async function listUserEnrolledCourseIds(
  database: Executor,
  userId: string,
) {
  const rows = await database
    .selectFrom("enrollments as e")
    .leftJoin("access_grants as g", (join) =>
      join
        .onRef("g.user_id", "=", "e.user_id")
        .onRef("g.course_id", "=", "e.course_id"),
    )
    .select("e.course_id")
    .where("e.user_id", "=", userId)
    .where("e.status", "=", "active")
    .where((eb) =>
      eb.or([
        eb("e.access_expires_at", "is", null),
        eb("e.access_expires_at", ">", new Date()),
      ]),
    )
    // Part of a course (a link that opens only some of its sections) is
    // not the course: the whole of it can still be bought, as an upgrade.
    .where(
      sql<boolean>`not coalesce(g.source = 'linked_course' and g.section_ids is not null, false)`,
    )
    .execute();

  return rows.map((r) => r.course_id);
}

export async function listActiveUserIdsByCourseId(
  database: Executor,
  courseId: string,
) {
  const rows = await database
    .selectFrom("enrollments")
    .innerJoin("users", "users.id", "enrollments.user_id")
    .select("user_id")
    .where("users.is_deleted", "=", false)
    .where("course_id", "=", courseId)
    .where("status", "=", "active")
    .where((expression) =>
      expression.or([
        expression("access_expires_at", "is", null),
        expression("access_expires_at", ">", new Date()),
      ]),
    )
    .execute();
  return rows.map((row) => row.user_id);
}

export async function getEnrollmentStats(
  database: Executor,
  filters: EnrollmentAnalyticsFilters,
): Promise<{ totalEnrollments: number }> {
  const courseIds = toCourseIdList(filters.courseId);

  let query = database
    .selectFrom("enrollments")
    .select(sql<number>`count(*)::int`.as("total"));

  if (courseIds.length > 0) {
    query = query.where("course_id", "in", courseIds);
  }
  if (filters.from) {
    query = query.where("created_at", ">=", filters.from);
  }
  if (filters.to) {
    query = query.where("created_at", "<=", filters.to);
  }

  const row = await query.executeTakeFirst();
  return { totalEnrollments: Number(row?.total ?? 0) };
}

/**
 * Counts enrollment-row creation events in 8-hour buckets of the zone's
 * days, each named by the local day and hour it starts at ("2027-01-01 08").
 * `to` is an exclusive upper bound so the returned buckets compose cleanly
 * into the adjacent current and previous seven-day windows.
 */
export async function getEnrollmentActivityBuckets(
  database: Executor,
  filters: EnrollmentAnalyticsFilters & { timeZone: string },
): Promise<Array<{ localStart: string; value: number }>> {
  const courseIds = toCourseIdList(filters.courseId);
  const local = sql`created_at at time zone ${filters.timeZone}`;
  const bucketStart = sql<string>`to_char(date_trunc('day', ${local}) + floor(extract(hour from ${local}) / 8) * interval '8 hours', 'YYYY-MM-DD HH24')`;

  let query = database
    .selectFrom("enrollments")
    .select([
      bucketStart.as("local_start"),
      sql<number>`count(*)::int`.as("value"),
    ])
    // By position: the zone is a parameter, and repeated it would be another.
    .groupBy(sql`1`)
    .orderBy(sql`1`);

  if (courseIds.length > 0) {
    query = query.where("course_id", "in", courseIds);
  }
  if (filters.from) {
    query = query.where("created_at", ">=", filters.from);
  }
  if (filters.to) {
    query = query.where("created_at", "<", filters.to);
  }

  const rows = await query.execute();
  return rows.map((row) => ({
    localStart: row.local_start,
    value: Number(row.value),
  }));
}

export async function listTopCoursesByEnrollment(
  database: Executor,
  options: {
    limit: number;
    from?: Date;
    to?: Date;
    courseId?: string | string[];
  },
): Promise<Array<{ courseId: string; enrollmentCount: number }>> {
  let query = database
    .selectFrom("enrollments")
    .select(["course_id", sql<number>`count(*)::int`.as("enrollment_count")])
    .groupBy("course_id")
    .orderBy(sql`count(*)`, "desc")
    .limit(options.limit);

  if (options.from) {
    query = query.where("created_at", ">=", options.from);
  }
  if (options.to) {
    query = query.where("created_at", "<=", options.to);
  }
  const courseIds = toCourseIdList(options.courseId);
  if (courseIds.length > 0) {
    query = query.where("course_id", "in", courseIds);
  }

  const rows = await query.execute();
  return rows.map((row) => ({
    courseId: row.course_id,
    enrollmentCount: Number(row.enrollment_count),
  }));
}

export async function listEnrollmentCountsByCourse(
  database: Executor,
  options: { courseId?: string | string[] } = {},
): Promise<Array<{ courseId: string; enrollmentCount: number }>> {
  const courseIds = toCourseIdList(options.courseId);
  if (courseIds.length === 0) return [];

  const rows = await database
    .selectFrom("enrollments")
    .select(["course_id", sql<number>`count(*)::int`.as("enrollment_count")])
    .where("course_id", "in", courseIds)
    .groupBy("course_id")
    .execute();

  return rows.map((row) => ({
    courseId: row.course_id,
    enrollmentCount: Number(row.enrollment_count),
  }));
}

export async function insertEnrollment(
  database: Executor,
  values: {
    id: string;
    user_id: string;
    course_id: string;
    order_id?: string | null;
    status: EnrollmentStatus;
    source: EnrollmentSource;
    access_starts_at?: Date;
    access_expires_at?: Date | null;
    created_at?: Date;
    updated_at?: Date;
  },
) {
  const written = await database
    .insertInto("enrollments")
    .values(values)
    .onConflict((oc) =>
      // Reactivates on repurchase — mirrors access.repository.ts's
      // insertAccessGrant upsert. A plain `doNothing()` here (the previous
      // behavior) meant a course bought again after a refund left this row
      // stuck "revoked" forever even though the matching access_grants row
      // correctly flips back to "active": grantAccessForOrder calls this
      // with status "active" on every purchase, and the unique constraint
      // on (user_id, course_id) made that a no-op instead of a reactivation.
      // Refreshes every field a fresh insert would set — order_id included,
      // so this reactivated row correctly points at the *new* purchase
      // (the order that will actually revoke it on refund), not whichever
      // order originally created the row.
      //
      // As in insertAccessGrant: a live enrollment never has its access
      // period shortened by a later purchase.
      oc.columns(["user_id", "course_id"]).doUpdateSet({
        order_id: values.order_id ?? null,
        status: values.status,
        source: values.source,
        access_starts_at: values.access_starts_at ?? new Date(),
        access_expires_at: sql<Date | null>`case
          when enrollments.status <> 'active'
            or (enrollments.access_expires_at is not null
                and enrollments.access_expires_at <= now())
            then excluded.access_expires_at
          when enrollments.access_expires_at is null
            or excluded.access_expires_at is null
            then null
          else greatest(enrollments.access_expires_at, excluded.access_expires_at)
        end`,
        updated_at: new Date(),
      }),
    )
    .returning(startedAccess.as("started_access"))
    .execute();
  await recordStartedAccess(database, written);
}

/**
 * Revokes every enrollment row belonging to an order — mirrors
 * access.repository.ts's revokeAccessGrantsByOrderId. Scoping by `order_id`
 * (not `(user_id, course_id)` alone) matters because a user can own the
 * same course through two
 * different orders — e.g. bought directly under order A, then separately
 * bought a bundle containing it under order C (bundle purchase is only
 * blocked when *every* member course is already owned). Refunding order C
 * must revoke only the enrollment order C is currently responsible for, not
 * every enrollment for that (user, course) pair regardless of which order
 * granted it.
 */
export async function revokeEnrollmentsByOrderId(
  database: Executor,
  orderId: string,
) {
  return await database
    .updateTable("enrollments")
    .set({
      status: "revoked",
      updated_at: new Date(),
    })
    .where("order_id", "=", orderId)
    .returningAll()
    .execute();
}

/** Courses whose live enrollment currently belongs to an order. */
export async function listActiveEnrollmentCourseIdsByOrderId(
  database: Executor,
  orderId: string,
): Promise<string[]> {
  const rows = await database
    .selectFrom("enrollments")
    .select("course_id")
    .where("order_id", "=", orderId)
    .where("status", "=", "active")
    .execute();
  return rows.map((row) => row.course_id);
}

/** Mirrors access.repository.ts's setOrderGrantsHeld. */
export async function setOrderEnrollmentsHeld(
  database: Executor,
  input: {
    orderId: string;
    courseIds?: readonly string[];
    exceptCourseIds?: readonly string[];
    held: boolean;
  },
) {
  if (input.courseIds && input.courseIds.length === 0) return;
  let query = database
    .updateTable("enrollments")
    .set({
      status: input.held ? "suspended" : "active",
      updated_at: new Date(),
    })
    .where("order_id", "=", input.orderId)
    .where("status", "=", input.held ? "active" : "suspended");
  if (input.courseIds) {
    query = query.where("course_id", "in", [...input.courseIds]);
  }
  if (input.exceptCourseIds?.length) {
    query = query.where("course_id", "not in", [...input.exceptCourseIds]);
  }
  await query.execute();
}

/** Mirrors access.repository.ts's setAccessGrantValidUntil. */
export async function setEnrollmentAccessEnd(
  database: Executor,
  input: { orderId: string; courseId: string; accessExpiresAt: Date | null },
) {
  await database
    .updateTable("enrollments")
    .set({ access_expires_at: input.accessExpiresAt, updated_at: new Date() })
    .where("order_id", "=", input.orderId)
    .where("course_id", "=", input.courseId)
    .execute();
}

/** Mirrors access.repository.ts's reassignAccessGrantOrder. */
export async function reassignEnrollmentOrder(
  database: Executor,
  input: {
    fromOrderId: string;
    courseId: string;
    toOrderId: string;
    source: EnrollmentSource;
  },
) {
  return await database
    .updateTable("enrollments")
    .set({
      order_id: input.toOrderId,
      source: input.source,
      updated_at: new Date(),
    })
    .where("order_id", "=", input.fromOrderId)
    .where("course_id", "=", input.courseId)
    .returningAll()
    .execute();
}

export async function revokeEnrollmentsForOrderCourse(
  database: Executor,
  orderId: string,
  courseId: string,
) {
  return await database
    .updateTable("enrollments")
    .set({
      status: "revoked",
      updated_at: new Date(),
    })
    .where("order_id", "=", orderId)
    .where("course_id", "=", courseId)
    .returningAll()
    .execute();
}
