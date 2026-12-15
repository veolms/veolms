import { sql, type Kysely } from "kysely";

/**
 * `chapter_thumbnail_jobs`: chapter frames for the built-in media worker
 * (VIDEO_DISPATCH_STRATEGY=worker). One row per video: a new request while
 * one is queued or running adds its times to that row (`revision` goes up,
 * so the running worker knows to go round again). The worker writes
 * `public/chapter-thumbnails/<media>/<second>.webp` and moves the seconds
 * it wrote to `captured_times`; the API sweeper records them on the lesson
 * chapters and empties the list. The row goes with its media.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await database.schema
    .createTable("chapter_thumbnail_jobs")
    .addColumn("id", "uuid", (column) => column.primaryKey())
    .addColumn("media_id", "uuid", (column) =>
      column
        .notNull()
        .unique()
        .references("media_assets.id")
        .onDelete("cascade"),
    )
    .addColumn("source_key", "text", (column) => column.notNull())
    .addColumn("source_size", "bigint", (column) =>
      column.notNull().defaultTo(0),
    )
    .addColumn("times", sql`integer[]`, (column) =>
      column.notNull().defaultTo(sql`'{}'::integer[]`),
    )
    .addColumn("captured_times", sql`integer[]`, (column) =>
      column.notNull().defaultTo(sql`'{}'::integer[]`),
    )
    .addColumn("revision", "integer", (column) => column.notNull().defaultTo(1))
    .addColumn("status", "text", (column) =>
      column.notNull().defaultTo("queued"),
    )
    .addColumn("attempts", "integer", (column) => column.notNull().defaultTo(0))
    .addColumn("max_attempts", "integer", (column) =>
      column.notNull().defaultTo(3),
    )
    .addColumn("worker_id", "text")
    .addColumn("lease_expires_at", "timestamptz")
    .addColumn("error_message", "text")
    .addColumn("started_at", "timestamptz")
    .addColumn("completed_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addColumn("updated_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addCheckConstraint(
      "chapter_thumbnail_jobs_status_valid",
      sql`status in ('queued', 'processing', 'completed', 'failed')`,
    )
    .execute();
  // The worker's claim (oldest queued first) and the sweeper (expired leases).
  await sql`
    create index if not exists idx_chapter_thumbnail_jobs_open
    on chapter_thumbnail_jobs (status, created_at)
    where status in ('queued', 'processing')
  `.execute(database);
  // The sweeper: frames written but not yet recorded on the chapters.
  await sql`
    create index if not exists idx_chapter_thumbnail_jobs_captured
    on chapter_thumbnail_jobs (updated_at)
    where cardinality(captured_times) > 0
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await database.schema
    .dropTable("chapter_thumbnail_jobs")
    .ifExists()
    .execute();
}
