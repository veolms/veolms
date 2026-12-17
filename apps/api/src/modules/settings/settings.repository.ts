import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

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
