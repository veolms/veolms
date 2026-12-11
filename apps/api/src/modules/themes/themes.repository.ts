import type { DatabaseExecutor, UserThemeVisibility } from "@veolms/database";
import { sql } from "kysely";

export interface UserThemeRow {
  id: string;
  owner_id: string;
  name: string;
  document: unknown;
  schema_version: number;
  visibility: UserThemeVisibility;
  revision: number;
  created_at: Date;
  updated_at: Date;
}

export interface ThemeSummaryRow {
  id: string;
  name: string;
  schema_version: number;
  visibility: UserThemeVisibility;
  revision: number;
  created_at: Date;
  updated_at: Date;
}

const SUMMARY_COLUMNS = [
  "id",
  "name",
  "schema_version",
  "visibility",
  "revision",
  "created_at",
  "updated_at",
] as const;

/**
 * Every query is scoped by `owner_id`. There is deliberately no lookup by id
 * alone: another learner's theme must be indistinguishable from one that
 * does not exist.
 */
export async function listThemes(
  database: DatabaseExecutor,
  ownerId: string,
): Promise<ThemeSummaryRow[]> {
  return await database
    .selectFrom("user_themes")
    .select(SUMMARY_COLUMNS)
    .where("owner_id", "=", ownerId)
    .orderBy("updated_at", "desc")
    .orderBy("id", "asc")
    .execute();
}

export async function findTheme(
  database: DatabaseExecutor,
  ownerId: string,
  themeId: string,
): Promise<UserThemeRow | null> {
  const row = await database
    .selectFrom("user_themes")
    .selectAll()
    .where("id", "=", themeId)
    .where("owner_id", "=", ownerId)
    .executeTakeFirst();
  return row ?? null;
}

export interface InsertThemeInput {
  ownerId: string;
  name: string;
  document: unknown;
  schemaVersion: number;
}

export async function insertTheme(
  database: DatabaseExecutor,
  input: InsertThemeInput,
): Promise<UserThemeRow> {
  const document = JSON.stringify(input.document);
  return await database
    .insertInto("user_themes")
    .values({
      owner_id: input.ownerId,
      name: input.name,
      document: sql`${document}::jsonb`,
      schema_version: input.schemaVersion,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export interface UpdateThemeInput {
  ownerId: string;
  themeId: string;
  expectedRevision: number;
  name: string;
  document: unknown;
  schemaVersion: number;
}

/**
 * The revision check is in the WHERE clause, so two saves from the same
 * starting revision cannot both succeed. A null result means either the row
 * is gone/not the owner's or its revision moved; the service tells those
 * apart with a second owner-scoped read.
 */
export async function updateTheme(
  database: DatabaseExecutor,
  input: UpdateThemeInput,
): Promise<UserThemeRow | null> {
  const document = JSON.stringify(input.document);
  const row = await database
    .updateTable("user_themes")
    .set({
      name: input.name,
      document: sql`${document}::jsonb`,
      schema_version: input.schemaVersion,
      revision: sql`revision + 1`,
      updated_at: sql`current_timestamp`,
    })
    .where("id", "=", input.themeId)
    .where("owner_id", "=", input.ownerId)
    .where("revision", "=", input.expectedRevision)
    .returningAll()
    .executeTakeFirst();
  return row ?? null;
}

export async function deleteTheme(
  database: DatabaseExecutor,
  ownerId: string,
  themeId: string,
): Promise<boolean> {
  const result = await database
    .deleteFrom("user_themes")
    .where("id", "=", themeId)
    .where("owner_id", "=", ownerId)
    .executeTakeFirst();
  return result.numDeletedRows > 0n;
}
