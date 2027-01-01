import { SETTINGS_REVISION_LIST_MAX } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

export interface UserSettingsRow {
  owner_id: string;
  settings: unknown;
  settings_version: number;
  revision: number;
  created_at: Date;
  updated_at: Date;
}

/**
 * Every query is scoped by `owner_id`. The owner is the primary key, so one
 * account can never have two settings rows and one learner's file is never
 * visible to another.
 */
export async function findSettings(
  database: DatabaseExecutor,
  ownerId: string,
): Promise<UserSettingsRow | null> {
  const row = await database
    .selectFrom("user_settings")
    .selectAll()
    .where("owner_id", "=", ownerId)
    .executeTakeFirst();
  return row ?? null;
}

export interface InsertSettingsInput {
  ownerId: string;
  settings: unknown;
  settingsVersion: number;
}

export async function insertSettings(
  database: DatabaseExecutor,
  input: InsertSettingsInput,
): Promise<UserSettingsRow> {
  const settings = JSON.stringify(input.settings);
  return await database
    .insertInto("user_settings")
    .values({
      owner_id: input.ownerId,
      settings: sql`${settings}::jsonb`,
      settings_version: input.settingsVersion,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export interface UserSettingsRevisionRow {
  id: string;
  owner_id: string;
  sequence: number;
  settings: unknown;
  settings_version: number;
  display_name: string | null;
  created_at: Date;
}

export interface InsertSettingsRevisionInput {
  ownerId: string;
  sequence: number;
  settings: unknown;
  settingsVersion: number;
}

export async function lockSettings(
  database: DatabaseExecutor,
  ownerId: string,
): Promise<UserSettingsRow | null> {
  const row = await database
    .selectFrom("user_settings")
    .selectAll()
    .where("owner_id", "=", ownerId)
    .forUpdate()
    .executeTakeFirst();
  return row ?? null;
}

/** The service's effectiveThemeConfig in SQL: JSONB text has a fixed key order. */
function effectiveTokens(tokens: RawBuilder<unknown>): RawBuilder<string> {
  return sql<string>`regexp_replace(regexp_replace(lower((${tokens})::text), ${"(\\\\[tnrf]|\\s)+"}, ' ', 'g'), ${" ?([(),/]) ?"}, ${"\\1"}, 'g')`;
}

/**
 * Whether an immutable revision already holds this effective theme palette,
 * whatever spaces or capitals its colours have. Only the modes in `tokens`
 * affect the theme.
 */
export async function hasSettingsRevisionWithThemeTokens(
  database: DatabaseExecutor,
  ownerId: string,
  tokens: unknown,
): Promise<boolean> {
  const value = JSON.stringify(tokens);
  const row = await database
    .selectFrom("user_settings_revisions")
    .select("id")
    .where("owner_id", "=", ownerId)
    .where(
      sql<boolean>`${effectiveTokens(sql`settings -> 'methods' -> 'theme' -> 'tokens'`)} = ${effectiveTokens(sql`${value}::jsonb`)}`,
    )
    .executeTakeFirst();
  return row !== undefined;
}

export async function listSettingsRevisions(
  database: DatabaseExecutor,
  ownerId: string,
): Promise<UserSettingsRevisionRow[]> {
  return await database
    .selectFrom("user_settings_revisions")
    .selectAll()
    .where("owner_id", "=", ownerId)
    .orderBy("sequence", "desc")
    .limit(SETTINGS_REVISION_LIST_MAX)
    .execute();
}

export async function findSettingsRevision(
  database: DatabaseExecutor,
  ownerId: string,
  revisionId: string,
): Promise<UserSettingsRevisionRow | null> {
  const row = await database
    .selectFrom("user_settings_revisions")
    .selectAll()
    .where("owner_id", "=", ownerId)
    .where("id", "=", revisionId)
    .executeTakeFirst();
  return row ?? null;
}

export async function findNextSettingsRevisionSequence(
  database: DatabaseExecutor,
  ownerId: string,
): Promise<number> {
  const row = await database
    .selectFrom("user_settings_revisions")
    .select((eb) => eb.fn.max("sequence").as("maxSequence"))
    .where("owner_id", "=", ownerId)
    .executeTakeFirst();
  const maxSequence =
    typeof row?.maxSequence === "number" ? row.maxSequence : 0;
  return maxSequence + 1;
}

export interface RenameSettingsRevisionInput {
  ownerId: string;
  revisionId: string;
  displayName: string | null;
}

export async function renameSettingsRevision(
  database: DatabaseExecutor,
  input: RenameSettingsRevisionInput,
): Promise<UserSettingsRevisionRow | null> {
  const row = await database
    .updateTable("user_settings_revisions")
    .set({ display_name: input.displayName })
    .where("owner_id", "=", input.ownerId)
    .where("id", "=", input.revisionId)
    .returningAll()
    .executeTakeFirst();
  return row ?? null;
}

export async function insertSettingsRevision(
  database: DatabaseExecutor,
  input: InsertSettingsRevisionInput,
): Promise<UserSettingsRevisionRow> {
  const settings = JSON.stringify(input.settings);
  return await database
    .insertInto("user_settings_revisions")
    .values({
      owner_id: input.ownerId,
      sequence: input.sequence,
      settings: sql`${settings}::jsonb`,
      settings_version: input.settingsVersion,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export interface UpdateSettingsInput {
  ownerId: string;
  expectedRevision: number;
  settings: unknown;
  settingsVersion: number;
}

/**
 * The revision check is in the WHERE clause, so two saves from the same
 * starting revision cannot both succeed. A null result means the row is gone
 * or its revision moved; the service tells those apart with a second read.
 */
export async function updateSettings(
  database: DatabaseExecutor,
  input: UpdateSettingsInput,
): Promise<UserSettingsRow | null> {
  const settings = JSON.stringify(input.settings);
  const row = await database
    .updateTable("user_settings")
    .set({
      settings: sql`${settings}::jsonb`,
      settings_version: input.settingsVersion,
      revision: sql`revision + 1`,
      updated_at: sql`current_timestamp`,
    })
    .where("owner_id", "=", input.ownerId)
    .where("revision", "=", input.expectedRevision)
    .returningAll()
    .executeTakeFirst();
  return row ?? null;
}
