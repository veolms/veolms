import { sql } from "kysely";
import type { ExpressionBuilder } from "kysely";
import type { StudentListQuery } from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import { exactCursorTimestamp, isCursorUuid } from "../../lib/keyset.ts";
import { escapeLikePattern } from "../../lib/like-pattern.ts";
import { fuzzyMatchesAny } from "../../lib/fuzzy-search.ts";
import { refundsOfLine } from "../analytics/analytics.repository.ts";

export type StudentsExecutor = DatabaseExecutor;

/**
 * Subquery of user ids that count as "students": holders of the student
 * role in either role system, or anyone with an enrollment. Used as a
 * semi-join (`u.id IN (...)`) so Postgres computes the union once and
 * hash-joins it, instead of probing three EXISTS subqueries per user row.
 */
function isStudentUserIds(
  eb: ExpressionBuilder<Database & { u: Database["users"] }, "u">,
) {
  return eb
    .selectFrom("user_roles as ur")
    .innerJoin("roles as r", "r.id", "ur.role_id")
    .select("ur.user_id")
    .where("r.name", "=", "student")
    .union(
      eb
        .selectFrom("role_assignments as ra")
        .innerJoin("roles as r2", "r2.id", "ra.role_id")
        .select("ra.user_id")
        .where("r2.name", "=", "student"),
    )
    .union(
      eb.selectFrom("enrollments as e_students").select("e_students.user_id"),
    );
}

type UserExpressionBuilder = ExpressionBuilder<
  Database & { u: Database["users"] },
  "u"
>;

/**
 * The students search: name, username or email contain the text (a leading
 * "@" is dropped). With `includePhone` a search made only of phone
 * characters also matches the phone number by its digits, so "+91 98765
 * 43210" and "9876543210" both find "+919876543210".
 * A full UUID matches only the user with that id.
 */
function studentSearchCondition(
  search: string,
  { includePhone }: { includePhone: boolean },
) {
  const cleanSearch = search.replace(/^@+/, "").trim();
  if (!cleanSearch) return null;
  // Cast: the type guard would otherwise narrow the text search below to never.
  if (isCursorUuid(cleanSearch as unknown)) {
    return (eb: UserExpressionBuilder) => eb("u.id", "=", cleanSearch);
  }
  // "%", "_" and "\\" in the search are matched as typed.
  const term = `%${escapeLikePattern(cleanSearch)}%`;
  const phoneDigits = /^[+\d\s().-]+$/.test(cleanSearch)
    ? cleanSearch.replace(/\D/g, "")
    : "";
  return (eb: UserExpressionBuilder) =>
    eb.or([
      eb("u.display_name", "ilike", term),
      eb("u.username", "ilike", term),
      eb("u.email", "ilike", term),
      fuzzyMatchesAny(cleanSearch, [
        sql.ref("u.display_name"),
        sql.ref("u.username"),
      ]),
      ...(includePhone && phoneDigits.length >= 3
        ? [
            eb(
              sql<string>`regexp_replace(u.phone_no, '[^0-9]', '', 'g')`,
              "like",
              `%${phoneDigits}%`,
            ),
          ]
        : []),
    ]);
}

/**
 * Ids of the non-deleted courses a creator owns. Every query below takes an
 * optional `creatorId`: when set (a non-admin caller) the student
 * population, the filters, the sort keys and the per-student aggregates all
 * look only at that creator's courses, so an instructor never sees learners
 * — or enrollments and progress — that belong to someone else's course.
 */
function ownedCourseIds(creatorId: string) {
  return sql<string>`(
    select c_owned.id
    from courses as c_owned
    where c_owned.creator_id = ${creatorId}
      and c_owned.deleted_at is null
  )`;
}

/** Enrollments of the outer user row, optionally narrowed. */
function userEnrollments(
  eb: UserExpressionBuilder,
  filter: {
    courseIds?: readonly string[];
    activeOnly?: boolean;
    creatorId?: string;
  },
) {
  let query = eb
    .selectFrom("enrollments as e")
    .select("e.id")
    .whereRef("e.user_id", "=", "u.id");

  if (filter.courseIds && filter.courseIds.length > 0) {
    query = query.where("e.course_id", "in", filter.courseIds);
  }
  if (filter.activeOnly) {
    query = query.where("e.status", "=", "active");
  }
  if (filter.creatorId) {
    query = query.where("e.course_id", "in", ownedCourseIds(filter.creatorId));
  }
  return query;
}

/** Fully completed lessons of the outer user row (the "completed" filter). */
function completedProgress(eb: UserExpressionBuilder, creatorId?: string) {
  let query = eb
    .selectFrom("learning_progress as lp")
    .select("lp.id")
    .whereRef("lp.user_id", "=", "u.id")
    .where("lp.progress_percent", ">=", 100);

  if (creatorId) {
    query = query.where("lp.course_id", "in", ownedCourseIds(creatorId));
  }
  return query;
}

export interface ListStudentsOptions {
  cursor?: string;
  limit: number;
  search?: string;
  courseId?: string | string[];
  courseMode?: "include" | "exclude";
  studentType?: "free" | "paid";
  status?: StudentListQuery["status"];
  sortBy?: "recent" | "enrolled" | "name" | "courses" | "progress";
  reverse?: boolean;
  /** Restrict to learners of this creator's courses (non-admin callers). */
  creatorId?: string;
  /** Also match the search against phone numbers (admins only). */
  searchPhone?: boolean;
}

export interface StudentCountOptions {
  courseId?: string | string[];
  courseMode?: "include" | "exclude";
  studentType?: "free" | "paid";
  search?: string;
  status?: StudentListQuery["status"];
  /** Only those who have a course (the "enrolled" order lists no others). */
  withCourse?: boolean;
  /** Restrict to learners of this creator's courses (non-admin callers). */
  creatorId?: string;
  /** Also match the search against phone numbers (admins only). */
  searchPhone?: boolean;
}

export type StudentListSort = NonNullable<ListStudentsOptions["sortBy"]>;

export type StudentListCursor =
  | { sortBy: "recent"; createdAt: string; id: string }
  | { sortBy: "enrolled"; enrolledAt: string; id: string }
  | { sortBy: "name"; name: string; id: string }
  | { sortBy: "courses"; courses: number; id: string }
  | { sortBy: "progress"; progress: number; id: string };

const studentListSorts: readonly StudentListSort[] = [
  "recent",
  "enrolled",
  "name",
  "courses",
  "progress",
];

/**
 * Cursors are opaque to clients but include the complete sort position so
 * every supported ordering can seek without skipping or duplicating rows.
 */
export function encodeStudentListCursor(cursor: StudentListCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

/** A time as the database writes it as text, which is how the enrolled cursor
 * keeps it. It goes back to the database as it is, so nothing else may. */
function isDatabaseTime(value: string): boolean {
  const day =
    /^([1-9]\d{3}-\d\d-\d\d) ([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?[+-](0\d|1[0-4])(:[0-5]\d)?$/.exec(
      value,
    )?.[1];
  if (!day) return false;
  const date = new Date(`${day}T00:00:00Z`);
  // 30 February rolls over to March, so it does not come back the same.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

export function decodeStudentListCursor(
  value: string | undefined,
): StudentListCursor | null {
  if (!value) return null;

  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (!parsed || typeof parsed !== "object") return null;

    const cursor = parsed as Record<string, unknown>;
    if (
      typeof cursor.sortBy !== "string" ||
      !studentListSorts.includes(cursor.sortBy as StudentListSort) ||
      // The id is compared as a uuid; anything else used to reach the
      // database and come back as a 500.
      !isCursorUuid(cursor.id)
    )
      return null;

    if (cursor.sortBy === "recent") {
      return typeof cursor.createdAt === "string" &&
        !Number.isNaN(new Date(cursor.createdAt).getTime())
        ? { sortBy: "recent", createdAt: cursor.createdAt, id: cursor.id }
        : null;
    }

    if (cursor.sortBy === "enrolled") {
      return typeof cursor.enrolledAt === "string" &&
        isDatabaseTime(cursor.enrolledAt)
        ? { sortBy: "enrolled", enrolledAt: cursor.enrolledAt, id: cursor.id }
        : null;
    }

    if (cursor.sortBy === "name") {
      return typeof cursor.name === "string"
        ? { sortBy: "name", name: cursor.name, id: cursor.id }
        : null;
    }

    if (cursor.sortBy === "courses") {
      return typeof cursor.courses === "number" &&
        Number.isFinite(cursor.courses)
        ? { sortBy: "courses", courses: cursor.courses, id: cursor.id }
        : null;
    }

    return typeof cursor.progress === "number" &&
      Number.isFinite(cursor.progress)
      ? { sortBy: "progress", progress: cursor.progress, id: cursor.id }
      : null;
  } catch {
    return null;
  }
}

/**
 * Bought a course or bundle that still has money in it: a line of a paid
 * order, less what was refunded of that line (Analytics' own sum, which
 * shares a whole-order refund over the lines). For a creator, only a line
 * that opened one of their courses.
 */
function hasPaid(userId: string, creatorId?: string) {
  return sql<boolean>`exists (
    select 1 from orders as o
    inner join order_items as oi on oi.order_id = o.id
    where o.user_id = ${sql.ref(userId)}
      and o.status in ('paid', 'partially_refunded')
      and oi.item_type in ('course', 'bundle')
      and oi.final_amount > ${refundsOfLine}
      ${
        creatorId
          ? sql`and (
              oi.course_id in ${ownedCourseIds(creatorId)}
              or (oi.item_type = 'bundle' and exists (
                select 1 from enrollments as e_paid
                where e_paid.order_id = o.id
                  and e_paid.course_id in ${ownedCourseIds(creatorId)}
              ))
            )`
          : sql``
      }
  )`;
}

/**
 * The students a search and its filters match, within the caller's own
 * courses when `creatorId` is set. The list, its count and its totals all
 * start from this, so they always speak of the same students.
 */
function matchingStudents(
  database: StudentsExecutor,
  options: StudentCountOptions,
) {
  let query = database
    .selectFrom("users as u")
    .where("u.is_deleted", "=", options.status === "deactivated")
    // Filter to users that are students (either have student role in
    // user_roles/role_assignments, or have an enrollment). Expressed as a
    // semi-join against a UNION rather than OR-of-three-EXISTS: the OR form
    // probes all three subqueries PER CANDIDATE ROW, which dominated the
    // measured latency of this endpoint at 10k users; the union is computed
    // once and hash-joined.
    .where("u.id", "in", isStudentUserIds);

  const creatorId = options.creatorId;
  if (creatorId) {
    query = query.where((eb) => eb.exists(userEnrollments(eb, { creatorId })));
  }

  if (options.search) {
    const search = studentSearchCondition(options.search, {
      includePhone: options.searchPhone === true,
    });
    if (search) query = query.where(search);
  }

  const courseIds = toIdList(options.courseId);
  if (courseIds.length > 0) {
    query = query.where((eb) => {
      const held = eb.exists(userEnrollments(eb, { courseIds, creatorId }));
      return options.courseMode === "exclude" ? eb.not(held) : held;
    });
  }

  if (options.withCourse) {
    query = query.where(
      sql<boolean>`exists (
        select 1 from enrollments as e_has
        inner join courses as c_has on c_has.id = e_has.course_id
        where e_has.user_id = u.id and c_has.deleted_at is null
        ${creatorId ? sql`and c_has.creator_id = ${creatorId}` : sql``}
      )`,
    );
  }

  if (options.studentType) {
    const paid = hasPaid("u.id", creatorId);
    query = query.where(
      options.studentType === "paid" ? paid : sql<boolean>`not ${paid}`,
    );
  }

  if (options.status === "active") {
    query = query.where((eb) =>
      eb.exists(userEnrollments(eb, { activeOnly: true, creatorId })),
    );
  } else if (options.status === "completed") {
    // Has at least one completed lesson or 100% progress
    query = query.where((eb) => eb.exists(completedProgress(eb, creatorId)));
  } else if (options.status === "inactive") {
    // No active enrollments
    query = query.where((eb) =>
      eb.not(eb.exists(userEnrollments(eb, { activeOnly: true, creatorId }))),
    );
  }

  return query;
}

/**
 * Lists student records with cursor-based pagination and search/filters.
 * Fetches limit + 1 rows to allow the service to determine whether a next page exists.
 */
export async function listStudentsPaginated(
  database: StudentsExecutor,
  options: ListStudentsOptions,
) {
  const sortBy = options.sortBy ?? "recent";
  const creatorId = options.creatorId;
  // The sort keys must count exactly what the service aggregates for the
  // row (it rebuilds the cursor from those aggregates), so they take the
  // same creator scope as the per-student queries further down.
  const enrolledCoursesSort = sql<number>`(
    select count(*)::int
    from enrollments as e_sort
    inner join courses as c_sort on c_sort.id = e_sort.course_id
    where e_sort.user_id = u.id
      and c_sort.deleted_at is null
      ${creatorId ? sql`and c_sort.creator_id = ${creatorId}` : sql``}
  )`;
  const progressSort = sql<number>`(
    select coalesce(avg(lp_sort.progress_percent), 0)::float
    from learning_progress as lp_sort
    where lp_sort.user_id = u.id
      ${creatorId ? sql`and lp_sort.course_id in ${ownedCourseIds(creatorId)}` : sql``}
  )`;
  const key = {
    recent: sql.ref("u.created_at"),
    enrolled: sql.ref("newest.enrolled_at"),
    name: sql.ref("u.display_name"),
    courses: enrolledCoursesSort,
    progress: progressSort,
  }[sortBy];
  // Names start at A; everything else starts at the newest or the most.
  const descending = (sortBy !== "name") !== Boolean(options.reverse);
  const direction = descending ? "desc" : "asc";

  let query = matchingStudents(database, options).select([
    "u.id",
    "u.username",
    "u.display_name",
    "u.email",
    "u.phone_no",
    "u.avatar_data_url",
    "u.created_at",
    // What the next page's cursor is made of. A time goes as text, which
    // keeps the microseconds a Date would lose.
    (sortBy === "enrolled"
      ? sql<string>`newest.enrolled_at::text`
      : sortBy === "courses" || sortBy === "progress"
        ? key
        : sql<null>`null`
    ).as("sort_key"),
  ]);
  // Each student's newest course date, worked out once for everybody. The
  // join also leaves out those with no course: they have no date to go by.
  if (sortBy === "enrolled") {
    query = query.innerJoin(
      sql<{ user_id: string }>`(
        select e_new.user_id, max(e_new.created_at) as enrolled_at
        from enrollments as e_new
        inner join courses as c_new on c_new.id = e_new.course_id
        where c_new.deleted_at is null
          ${creatorId ? sql`and c_new.creator_id = ${creatorId}` : sql``}
        group by e_new.user_id
      )`.as("newest"),
      (join) => join.onRef("newest.user_id", "=", "u.id"),
    ) as unknown as typeof query;
  }

  const cursor = decodeStudentListCursor(options.cursor);
  if (cursor?.sortBy === sortBy) {
    const after =
      cursor.sortBy === "recent"
        ? exactCursorTimestamp(
            ["users"],
            "created_at",
            cursor.id,
            new Date(cursor.createdAt),
          )
        : cursor.sortBy === "enrolled"
          ? sql`${cursor.enrolledAt}::timestamptz`
          : cursor.sortBy === "name"
            ? cursor.name
            : cursor.sortBy === "courses"
              ? cursor.courses
              : cursor.progress;
    const past = sql.raw(descending ? "<" : ">");
    query = query.where(
      sql<boolean>`(
        ${key} ${past} ${after}
        or (${key} = ${after} and u.id ${past} ${cursor.id})
      )`,
    );
  }

  return await query
    .orderBy(key, direction)
    .orderBy("u.id", direction)
    .limit(options.limit + 1)
    .execute();
}

/**
 * Counts total matching students.
 */
export async function countTotalStudents(
  database: StudentsExecutor,
  options: StudentCountOptions,
): Promise<number> {
  const result = await matchingStudents(database, options)
    .select((eb) => eb.fn.count<number>("u.id").as("total"))
    .executeTakeFirst();
  return Number(result?.total ?? 0);
}

/**
 * The numbers above the list, over every matching student. Each course's
 * and each student's progress is worked out and rounded as the service does
 * it for a row (`resolveCourseProgressPercent`), so these are what adding
 * up all the rows gives. `floor(x + 0.5)` is JavaScript's `Math.round`.
 * How many students match comes from the same statement, so the average is
 * never over a count read at another moment.
 */
export async function getStudentListTotals(
  database: StudentsExecutor,
  options: StudentCountOptions,
) {
  const creatorId = options.creatorId;
  const matching = matchingStudents(database, options).select("u.id");
  const { rows } = await sql<{
    matching_students: number;
    paid_learners: number;
    active_learners: number;
    enrollments: number;
    progress_sum: number;
  }>`
    with matching as materialized (${matching}),
    enrolled as materialized (
      select e.user_id, e.course_id
      from enrollments as e
      inner join courses as c on c.id = e.course_id
      where c.deleted_at is null
        and e.user_id in (select id from matching)
        ${creatorId ? sql`and c.creator_id = ${creatorId}` : sql``}
    ),
    lessons as (
      select cl.course_id, count(*) as published
      from course_lessons as cl
      where cl.is_published
        and cl.deleted_at is null
        and cl.course_id in (select course_id from enrolled)
      group by cl.course_id
    ),
    progress as (
      select
        lp.user_id,
        lp.course_id,
        count(*) filter (where lp.progress_percent >= 90) as completed,
        avg(lp.progress_percent)::float8 as average
      from learning_progress as lp
      where lp.user_id in (select user_id from enrolled)
      group by lp.user_id, lp.course_id
    ),
    per_student as (
      select
        count(*) as courses,
        floor(avg(least(100, floor(
          case
            when lessons.published > 0
              then coalesce(progress.completed, 0)::float8
                / lessons.published * 100
            else coalesce(progress.average, 0)
          end + 0.5
        ))) + 0.5) as progress
      from enrolled
      left join lessons using (course_id)
      left join progress using (user_id, course_id)
      group by enrolled.user_id
    )
    select
      (select count(*) from matching)::int as matching_students,
      (select count(*) from matching
        where ${hasPaid("matching.id", creatorId)})::int as paid_learners,
      count(*)::int as active_learners,
      coalesce(sum(courses), 0)::int as enrollments,
      coalesce(sum(progress), 0)::int as progress_sum
    from per_student
  `.execute(database);
  const totals = rows[0]!;
  return {
    matchingStudents: totals.matching_students,
    paidLearners: totals.paid_learners,
    activeLearners: totals.active_learners,
    enrollments: totals.enrollments,
    progressSum: totals.progress_sum,
  };
}

/** Counts unique student accounts created in a date range. */
export async function countStudentsCreatedBetween(
  database: StudentsExecutor,
  options: {
    courseId?: string | string[];
    from: Date;
    to: Date;
  },
): Promise<number> {
  let query = database
    .selectFrom("users as u")
    .select((eb) => eb.fn.count<number>("u.id").as("total"))
    .where("u.is_deleted", "=", false)
    .where("u.created_at", ">=", options.from)
    .where("u.created_at", "<=", options.to)
    // Keep this population definition aligned with countTotalStudents:
    // student-role users or users with at least one enrollment.
    .where((eb) =>
      eb.or([
        eb.exists(
          eb
            .selectFrom("user_roles as ur")
            .innerJoin("roles as r", "r.id", "ur.role_id")
            .select("r.id")
            .whereRef("ur.user_id", "=", "u.id")
            .where("r.name", "=", "student"),
        ),
        eb.exists(
          eb
            .selectFrom("role_assignments as ra")
            .innerJoin("roles as r", "r.id", "ra.role_id")
            .select("r.id")
            .whereRef("ra.user_id", "=", "u.id")
            .where("r.name", "=", "student"),
        ),
        eb.exists(
          eb
            .selectFrom("enrollments as e")
            .select("e.id")
            .whereRef("e.user_id", "=", "u.id"),
        ),
      ]),
    );

  const courseIds = toIdList(options.courseId);
  if (courseIds.length === 1) {
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom("enrollments as e")
          .select("e.id")
          .whereRef("e.user_id", "=", "u.id")
          .where("e.course_id", "=", courseIds[0]!),
      ),
    );
  } else if (courseIds.length > 1) {
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom("enrollments as e")
          .select("e.id")
          .whereRef("e.user_id", "=", "u.id")
          .where("e.course_id", "in", courseIds),
      ),
    );
  }

  const result = await query.executeTakeFirst();
  return Number(result?.total ?? 0);
}

function toIdList(courseId: string | string[] | undefined): string[] {
  if (!courseId) return [];
  return Array.isArray(courseId) ? courseId : [courseId];
}

/** Distinct users with learning-progress activity in the range. */
export async function getActiveLearnerCount(
  database: StudentsExecutor,
  options: { courseId?: string | string[]; from?: Date; to?: Date },
): Promise<number> {
  let query = database
    .selectFrom("learning_progress")
    .select(sql<number>`count(distinct user_id)::int`.as("count"));

  const courseIds = toIdList(options.courseId);
  if (courseIds.length > 0) {
    query = query.where("course_id", "in", courseIds);
  }
  if (options.from) {
    query = query.where("updated_at", ">=", options.from);
  }
  if (options.to) {
    query = query.where("updated_at", "<=", options.to);
  }

  const row = await query.executeTakeFirst();
  return Number(row?.count ?? 0);
}

/**
 * Batch loads enrollments for a list of student user IDs.
 */
export async function listEnrollmentsForUserIds(
  database: StudentsExecutor,
  userIds: string[],
  creatorId?: string,
) {
  if (userIds.length === 0) return [];
  let query = database
    .selectFrom("enrollments as e")
    .innerJoin("courses as c", "c.id", "e.course_id")
    .select(["e.user_id", "e.course_id", "e.created_at"])
    .where("e.user_id", "in", userIds)
    .where("c.deleted_at", "is", null);

  if (creatorId) {
    query = query.where("c.creator_id", "=", creatorId);
  }
  return await query.execute();
}

/**
 * Per-(user, course) progress aggregates, used by both the student list and
 * the student detail page.
 *
 * Both used to fetch every learning_progress row for their users and
 * aggregate in JS — ~100+ rows per active user, so a 50-student page moved
 * thousands of rows per request and page throughput was bound by Node
 * parsing them, not by the queries. This returns at most users x courses
 * rows with the same quantities the service was deriving. A lesson counts
 * as completed from 90% progress.
 */
export async function listProgressSummariesForUserIds(
  database: StudentsExecutor,
  userIds: string[],
  creatorId?: string,
) {
  if (userIds.length === 0) return [];
  let query = database
    .selectFrom("learning_progress as lp")
    .select([
      "lp.user_id",
      "lp.course_id",
      sql<number>`count(*)::int`.as("progress_rows"),
      sql<number>`(count(*) filter (where lp.progress_percent >= 90))::int`.as(
        "completed_lessons",
      ),
      sql<number>`avg(lp.progress_percent)::float`.as("avg_progress"),
      sql<Date>`max(lp.updated_at)`.as("last_activity_at"),
    ])
    .where("lp.user_id", "in", userIds);

  if (creatorId) {
    query = query.where("lp.course_id", "in", ownedCourseIds(creatorId));
  }
  return await query.groupBy(["lp.user_id", "lp.course_id"]).execute();
}

/**
 * Batch loads total published lesson counts for courses.
 */
export async function listCourseLessonCounts(
  database: StudentsExecutor,
  courseIds: string[],
) {
  if (courseIds.length === 0) return new Map<string, number>();
  const rows = await database
    .selectFrom("course_lessons as cl")
    .select(["cl.course_id", (eb) => eb.fn.count<number>("cl.id").as("cnt")])
    .where("cl.course_id", "in", courseIds)
    .where("cl.is_published", "=", true)
    .where("cl.deleted_at", "is", null)
    .groupBy("cl.course_id")
    .execute();

  const countMap = new Map<string, number>();
  for (const row of rows) {
    countMap.set(row.course_id, Number(row.cnt));
  }
  return countMap;
}

/**
 * Batch loads avatars for a list of student user IDs.
 */
export async function listAvatarsForUserIds(
  database: StudentsExecutor,
  userIds: string[],
) {
  if (userIds.length === 0) return [];
  return await database
    .selectFrom("user_avatars")
    .select([
      "id",
      "user_id",
      "source",
      "avatar_data_url",
      "created_at",
      "last_used_at",
    ])
    .where("user_id", "in", userIds)
    .orderBy("created_at", "desc")
    .execute();
}

/**
 * Finds a student user by username (case-insensitive, strips any leading @).
 *
 * Only resolves accounts that are students (same population as the list) —
 * this lookup used to return ANY non-deleted user, so the student detail
 * endpoint doubled as a profile reader for admins and other instructors.
 * With `creatorId` it additionally requires an enrollment in one of that
 * creator's courses.
 */
export async function findStudentByUsername(
  database: StudentsExecutor,
  username: string,
  options: {
    creatorId?: string | undefined;
    /** Deactivated accounts too, for those who may restore them. */
    closedToo?: boolean;
  } = {},
) {
  const { creatorId } = options;
  const cleanUsername = username.replace(/^@+/, "").trim();
  let query = database
    .selectFrom("users as u")
    .select([
      "u.id",
      "u.username",
      "u.display_name",
      "u.email",
      "u.phone_no",
      "u.avatar_data_url",
      "u.bio",
      "u.created_at",
      "u.is_deleted",
      "u.github_url",
      "u.github_public",
      "u.linkedin_url",
      "u.linkedin_public",
      "u.website_url",
      "u.website_public",
    ])
    .where((eb) =>
      eb.or([
        eb("u.username", "=", cleanUsername),
        eb(sql`LOWER(u.username)`, "=", cleanUsername.toLowerCase()),
      ]),
    )
    .where("u.id", "in", isStudentUserIds);

  if (!options.closedToo) query = query.where("u.is_deleted", "=", false);
  if (creatorId) {
    query = query.where((eb) => eb.exists(userEnrollments(eb, { creatorId })));
  }
  return await query.executeTakeFirst();
}

/**
 * Gets all enrolled courses and aggregated metrics for a specific student.
 */
export async function getStudentEnrolledCourses(
  database: StudentsExecutor,
  userId: string,
  creatorId?: string,
) {
  let query = database
    .selectFrom("enrollments as e")
    .innerJoin("courses as c", "c.id", "e.course_id")
    // The order behind the enrollment, so staff can refund it from here.
    .leftJoin("orders as o", "o.id", "e.order_id")
    .select([
      "e.course_id",
      "e.source as enrollment_source",
      "e.created_at as enrolled_at",
      "e.status as enrollment_status",
      "e.access_expires_at",
      "e.access_starts_at",
      "e.order_id",
      "o.status as order_status",
      "o.total_amount as order_total_amount",
      sql<Date | null>`(
        select max(r.created_at)
        from refunds as r
        where r.order_id = o.id and r.status = 'processed'
      )`.as("order_refunded_at"),
      "c.slug as course_slug",
      "c.title as course_title",
      "c.short_description as course_description",
      "c.thumbnail_url as course_thumbnail_url",
      "c.difficulty",
      "c.unlisted as course_unlisted",
    ])
    .where("e.user_id", "=", userId)
    .where("c.deleted_at", "is", null);

  if (creatorId) {
    query = query.where("c.creator_id", "=", creatorId);
  }
  return await query.orderBy("e.created_at", "desc").execute();
}

/**
 * The course each of these unlisted courses sells part of (a partial access:
 * a link that names sections), first link first.
 */
export async function listPartialAccessTargets(
  database: StudentsExecutor,
  partCourseIds: readonly string[],
) {
  if (partCourseIds.length === 0) return [];
  return await database
    .selectFrom("course_links")
    .select(["course_id", "linked_course_id"])
    .where("course_id", "in", [...partCourseIds])
    .where("section_ids", "is not", null)
    .orderBy("position", "asc")
    .orderBy("created_at", "asc")
    .execute();
}

/**
 * A learner's progress in a course counted over some of its sections only:
 * the part of it they hold. The same measures as
 * `listProgressSummariesForUserIds` and `listCourseLessonCounts`.
 */
export async function getSectionScopedProgress(
  database: StudentsExecutor,
  userId: string,
  courseId: string,
  sectionIds: readonly string[],
) {
  if (sectionIds.length === 0) {
    return {
      total_lessons: 0,
      progress_rows: 0,
      completed_lessons: 0,
      avg_progress: 0,
      last_activity_at: null,
    };
  }
  const [lessons, progress] = await Promise.all([
    database
      .selectFrom("course_lessons")
      .select((eb) => eb.fn.count<number>("id").as("n"))
      .where("course_id", "=", courseId)
      .where("section_id", "in", [...sectionIds])
      .where("is_published", "=", true)
      .where("deleted_at", "is", null)
      .executeTakeFirst(),
    database
      .selectFrom("learning_progress as lp")
      .innerJoin("course_lessons as l", "l.id", "lp.lesson_id")
      .select([
        sql<number>`count(*)::int`.as("progress_rows"),
        sql<number>`(count(*) filter (where lp.progress_percent >= 90))::int`.as(
          "completed_lessons",
        ),
        sql<number>`coalesce(avg(lp.progress_percent), 0)::float`.as(
          "avg_progress",
        ),
        sql<Date | null>`max(lp.updated_at)`.as("last_activity_at"),
      ])
      .where("lp.user_id", "=", userId)
      .where("lp.course_id", "=", courseId)
      .where("l.section_id", "in", [...sectionIds])
      // The lessons counted above: a hidden or deleted lesson's progress
      // would let the completed count pass the total.
      .where("l.is_published", "=", true)
      .where("l.deleted_at", "is", null)
      .executeTakeFirst(),
  ]);
  return {
    total_lessons: Number(lessons?.n ?? 0),
    progress_rows: progress?.progress_rows ?? 0,
    completed_lessons: progress?.completed_lessons ?? 0,
    avg_progress: progress?.avg_progress ?? 0,
    last_activity_at: progress?.last_activity_at ?? null,
  };
}

/**
 * The courses staff may open for a student by hand: published and not
 * deleted. Ids that are missing, deleted, draft or archived are left out.
 */
export async function listGrantableCourses(
  database: StudentsExecutor,
  courseIds: readonly string[],
) {
  if (courseIds.length === 0) return [];
  return await database
    .selectFrom("courses")
    .select(["id", "title"])
    .where("id", "in", [...courseIds])
    .where("status", "=", "published")
    .where("deleted_at", "is", null)
    .execute();
}
