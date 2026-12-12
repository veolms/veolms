import { sql, type Kysely } from "kysely";

/**
 * `video_jobs.post_processed_at`: when the API ran the after-publish side
 * effects (analytics event, lesson chapters) for a job the built-in media
 * worker completed. The worker writes straight to Postgres, so the API
 * sweeper picks up completed jobs where this is still null.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await database.schema
    .alterTable("video_jobs")
    .addColumn("post_processed_at", "timestamptz")
    .execute();
  await sql`
    create index if not exists idx_video_jobs_unprocessed_completed
    on video_jobs (updated_at)
    where status = 'completed' and kind = 'video'
      and profile_snapshot is not null and post_processed_at is null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists idx_video_jobs_unprocessed_completed`.execute(
    database,
  );
  await database.schema
    .alterTable("video_jobs")
    .dropColumn("post_processed_at")
    .execute();
}
