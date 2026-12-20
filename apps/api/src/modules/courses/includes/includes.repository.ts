import { type Kysely, sql } from "kysely";
import type { Database, DatabaseExecutor } from "@veolms/database";

const INCLUDE_COLUMNS = [
  "id",
  "text",
  "detail",
  "icon",
  "color",
  "kind",
  "position",
] as const;

/**
 * Holds a lock on this course's highlights until the transaction ends, so
 * two adds to the same course count and insert one after the other.
 */
export async function lockCourseIncludes(
  database: Kysely<Database>,
  courseId: string,
) {
  await sql`select pg_advisory_xact_lock(hashtext(${`veolms:course-includes:${courseId}`}))`.execute(
    database,
  );
}

export async function findMaxIncludePosition(
  database: Kysely<Database>,
  courseId: string,
) {
  return await database
    .selectFrom("course_includes")
    .select((eb) => eb.fn.max("position").as("max"))
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

export async function insertInclude(
  database: Kysely<Database>,
  values: {
    id: string;
    course_id: string;
    text: string;
    detail?: string | null;
    icon?: string | null;
    color?: string | null;
    kind?: "custom" | "video" | "access";
    position: number;
    created_at: Date;
    updated_at: Date;
  },
) {
  await database.insertInto("course_includes").values(values).execute();
}

export async function countIncludes(
  database: Kysely<Database>,
  courseId: string,
) {
  const row = await database
    .selectFrom("course_includes")
    .select((eb) => eb.fn.countAll<number>().as("count"))
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return Number(row?.count ?? 0);
}

export async function findIncludeById(
  database: Kysely<Database>,
  includeId: string,
  courseId: string,
) {
  return await database
    .selectFrom("course_includes")
    .select(INCLUDE_COLUMNS)
    .where("id", "=", includeId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

export async function findIncludesByCourseId(
  database: Kysely<Database>,
  courseId: string,
) {
  return await database
    .selectFrom("course_includes")
    .select(INCLUDE_COLUMNS)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .orderBy("position", "asc")
    .orderBy("created_at", "asc")
    .execute();
}

export async function updateInclude(
  database: Kysely<Database>,
  includeId: string,
  courseId: string,
  values: {
    text?: string;
    detail?: string | null;
    icon?: string | null;
    color?: string | null;
    position?: number;
    updated_at: Date;
  },
) {
  await database
    .updateTable("course_includes")
    .set(values)
    .where("id", "=", includeId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .execute();
}

/** Marks the line deleted; its row stays so Restore can bring it back. */
export async function deleteInclude(
  database: Kysely<Database>,
  includeId: string,
  courseId: string,
  now: Date,
) {
  return await database
    .updateTable("course_includes")
    .set({ deleted_at: now, updated_at: now })
    .where("id", "=", includeId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

/** A line whether or not it is deleted, for Restore. */
export async function findIncludeIncludingDeleted(
  database: DatabaseExecutor,
  includeId: string,
  courseId: string,
) {
  return await database
    .selectFrom("course_includes")
    .select(["id", "position", "deleted_at"])
    .where("id", "=", includeId)
    .where("course_id", "=", courseId)
    .executeTakeFirst();
}

/** Moves every shown line at `position` or later down one place. */
export async function shiftIncludesDown(
  database: DatabaseExecutor,
  courseId: string,
  position: number,
  now: Date,
) {
  await database
    .updateTable("course_includes")
    .set((eb) => ({ position: eb("position", "+", 1), updated_at: now }))
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .where("position", ">=", position)
    .execute();
}

export async function findShownIncludeAtPosition(
  database: DatabaseExecutor,
  courseId: string,
  position: number,
) {
  return await database
    .selectFrom("course_includes")
    .select("id")
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .where("position", "=", position)
    .executeTakeFirst();
}

export async function restoreInclude(
  database: DatabaseExecutor,
  includeId: string,
  courseId: string,
  now: Date,
) {
  await database
    .updateTable("course_includes")
    .set({ deleted_at: null, updated_at: now })
    .where("id", "=", includeId)
    .where("course_id", "=", courseId)
    .execute();
}

export async function updateIncludePosition(
  database: Kysely<Database>,
  includeId: string,
  courseId: string,
  position: number,
  now: Date,
) {
  await database
    .updateTable("course_includes")
    .set({ position, updated_at: now })
    .where("id", "=", includeId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .execute();
}
