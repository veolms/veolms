import { sql, type Kysely } from "kysely";
import type { Database } from "@veolms/database";

const OPTION_COLUMNS = ["id", "text", "detail", "icon", "color"] as const;

/** A creator's own options, oldest first (the order they wrote them). */
export async function findOptionsByOwner(
  database: Kysely<Database>,
  ownerId: string,
) {
  return await database
    .selectFrom("course_include_options")
    .select(OPTION_COLUMNS)
    .where("owner_id", "=", ownerId)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
}

/**
 * Holds a lock on this creator's options until the transaction ends, so two
 * option creations by the same creator run one after the other. A lock of
 * its own (keyed by the creator), not a row of another module's table.
 */
export async function lockOwner(database: Kysely<Database>, ownerId: string) {
  await sql`select pg_advisory_xact_lock(hashtext(${`veolms:course-include-options:${ownerId}`}))`.execute(
    database,
  );
}

/** The creator's option with this title (any case), other than `exceptId`. */
export async function findOptionByTitle(
  database: Kysely<Database>,
  ownerId: string,
  text: string,
  exceptId?: string,
) {
  let query = database
    .selectFrom("course_include_options")
    .select("id")
    .where("owner_id", "=", ownerId)
    .where(sql<string>`lower(text)`, "=", text.trim().toLowerCase());
  if (exceptId) query = query.where("id", "<>", exceptId);
  return await query.executeTakeFirst();
}

export async function countOptionsByOwner(
  database: Kysely<Database>,
  ownerId: string,
) {
  const row = await database
    .selectFrom("course_include_options")
    .select((eb) => eb.fn.countAll<number>().as("count"))
    .where("owner_id", "=", ownerId)
    .executeTakeFirst();
  return Number(row?.count ?? 0);
}

export async function findOptionById(
  database: Kysely<Database>,
  optionId: string,
  ownerId: string,
) {
  return await database
    .selectFrom("course_include_options")
    .select(OPTION_COLUMNS)
    .where("id", "=", optionId)
    .where("owner_id", "=", ownerId)
    .executeTakeFirst();
}

export async function insertOption(
  database: Kysely<Database>,
  values: {
    id: string;
    owner_id: string;
    text: string;
    detail: string | null;
    icon: string | null;
    color: string | null;
    created_at: Date;
    updated_at: Date;
  },
) {
  await database.insertInto("course_include_options").values(values).execute();
}

export async function updateOption(
  database: Kysely<Database>,
  optionId: string,
  ownerId: string,
  values: {
    text?: string;
    detail?: string | null;
    icon?: string | null;
    color?: string | null;
    updated_at: Date;
  },
) {
  return await database
    .updateTable("course_include_options")
    .set(values)
    .where("id", "=", optionId)
    .where("owner_id", "=", ownerId)
    .executeTakeFirst();
}

export async function deleteOption(
  database: Kysely<Database>,
  optionId: string,
  ownerId: string,
) {
  return await database
    .deleteFrom("course_include_options")
    .where("id", "=", optionId)
    .where("owner_id", "=", ownerId)
    .executeTakeFirst();
}
