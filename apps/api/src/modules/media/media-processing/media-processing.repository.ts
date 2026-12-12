import type { Database } from "@veolms/database";
import { sql, type Kysely, type Selectable } from "kysely";
import type { TranscodingProfileTable } from "@veolms/database";

/**
 * Persistence of the built-in media worker's site settings, transcoding
 * profiles, worker heartbeats and queue counts.
 */

export type TranscodingProfileRow = Selectable<TranscodingProfileTable>;

/** The stored settings document, or null when nothing was saved yet. */
export async function findMediaProcessingSettings(
  database: Kysely<Database>,
  options: { forUpdate?: boolean } = {},
): Promise<unknown> {
  let query = database
    .selectFrom("media_processing_settings")
    .select("settings")
    .where("id", "=", true);
  // Inside a transaction: hold the row until the read-merge-write is done.
  if (options.forUpdate) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  return row?.settings ?? null;
}

export async function saveMediaProcessingSettings(
  database: Kysely<Database>,
  input: { settings: unknown; updatedBy: string | null },
): Promise<void> {
  const settings = JSON.stringify(input.settings);
  await database
    .insertInto("media_processing_settings")
    .values({
      id: true,
      settings: sql`${settings}::jsonb`,
      updated_by: input.updatedBy,
    })
    .onConflict((conflict) =>
      conflict.column("id").doUpdateSet({
        settings: sql`${settings}::jsonb`,
        updated_by: input.updatedBy,
        updated_at: sql`current_timestamp`,
      }),
    )
    .execute();
}

export async function listTranscodingProfiles(
  database: Kysely<Database>,
): Promise<TranscodingProfileRow[]> {
  return await database
    .selectFrom("transcoding_profiles")
    .selectAll()
    .orderBy(sql`case when kind = 'builtin' then 0 else 1 end`)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
}

export async function findTranscodingProfileById(
  database: Kysely<Database>,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<TranscodingProfileRow | undefined> {
  let query = database
    .selectFrom("transcoding_profiles")
    .selectAll()
    .where("id", "=", id);
  if (options.forUpdate) query = query.forUpdate();
  return await query.executeTakeFirst();
}

export async function insertTranscodingProfile(
  database: Kysely<Database>,
  values: {
    id: string;
    name: string;
    base: TranscodingProfileRow["base"];
    ladder: unknown[];
    encoder: Record<string, unknown>;
    extraArgs: string[];
    createdBy: string | null;
  },
): Promise<TranscodingProfileRow> {
  return await database
    .insertInto("transcoding_profiles")
    .values({
      id: values.id,
      name: values.name,
      kind: "advanced",
      base: values.base,
      ladder: JSON.stringify(values.ladder),
      encoder: JSON.stringify(values.encoder),
      extra_args: values.extraArgs,
      created_by: values.createdBy,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function updateTranscodingProfile(
  database: Kysely<Database>,
  id: string,
  values: {
    name: string;
    ladder: unknown[];
    encoder: Record<string, unknown>;
    extraArgs: string[];
    isHidden: boolean;
  },
): Promise<TranscodingProfileRow | undefined> {
  return await database
    .updateTable("transcoding_profiles")
    .set({
      name: values.name,
      ladder: JSON.stringify(values.ladder),
      encoder: JSON.stringify(values.encoder),
      extra_args: values.extraArgs,
      is_hidden: values.isHidden,
      updated_at: new Date(),
    })
    .where("id", "=", id)
    .returningAll()
    .executeTakeFirst();
}

/** Deletes an Advanced profile; built-ins are never deleted. */
export async function deleteAdvancedTranscodingProfile(
  database: Kysely<Database>,
  id: string,
): Promise<boolean> {
  const result = await database
    .deleteFrom("transcoding_profiles")
    .where("id", "=", id)
    .where("kind", "=", "advanced")
    .executeTakeFirst();
  return Number(result.numDeletedRows) > 0;
}

export async function listMediaWorkers(database: Kysely<Database>) {
  return await database
    .selectFrom("media_workers")
    .selectAll()
    .orderBy("last_seen_at", "desc")
    .execute();
}

/** Video/audio job counts for the worker page. */
export async function countMediaJobQueue(
  database: Kysely<Database>,
  failedSince: Date,
): Promise<{ queued: number; running: number; failedLastDay: number }> {
  const row = await database
    .selectFrom("video_jobs")
    .select([
      sql<string>`count(*) filter (where status = 'queued')`.as("queued"),
      sql<string>`count(*) filter (where status in ('provisioning', 'processing'))`.as(
        "running",
      ),
      sql<string>`count(*) filter (where status = 'failed' and coalesce(failed_at, updated_at) >= ${failedSince})`.as(
        "failed_last_day",
      ),
    ])
    .executeTakeFirst();
  return {
    queued: Number(row?.queued ?? 0),
    running: Number(row?.running ?? 0),
    failedLastDay: Number(row?.failed_last_day ?? 0),
  };
}
