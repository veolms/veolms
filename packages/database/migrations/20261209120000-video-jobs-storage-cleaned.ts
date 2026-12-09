import { sql, type Kysely } from "kysely";

/**
 * `video_jobs.storage_cleaned_at`: when the API removed the files a finished
 * built-in media worker job left in storage that nothing plays (a cancelled
 * or failed attempt, a partial upload of a killed worker). The API sweeper
 * picks up finished worker jobs where this is still null.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await database.schema
    .alterTable("video_jobs")
    .addColumn("storage_cleaned_at", "timestamptz")
    .execute();
  await sql`
    create index if not exists idx_video_jobs_storage_uncleaned
    on video_jobs (updated_at)
    where status in ('completed', 'failed', 'cancelled')
      and profile_snapshot is not null and storage_cleaned_at is null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists idx_video_jobs_storage_uncleaned`.execute(
    database,
  );
  await database.schema
    .alterTable("video_jobs")
    .dropColumn("storage_cleaned_at")
    .execute();
}
