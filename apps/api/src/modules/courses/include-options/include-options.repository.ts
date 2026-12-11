import type { Kysely } from "kysely";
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
