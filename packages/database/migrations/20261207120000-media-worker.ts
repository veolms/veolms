import { sql, type Kysely } from "kysely";
import { BUILTIN_TRANSCODING_PROFILES } from "@veolms/contracts/media-processing";

/**
 * The built-in media worker (docs/media-worker-prd.md):
 * - `transcoding_profiles`, seeded with the four built-in profiles;
 * - `media_processing_settings`, one row of site-wide settings;
 * - `media_workers`, one row per running worker (heartbeats);
 * - `video_renditions`, per-quality status of a job;
 * - lease, stage, snapshot and kind columns on `video_jobs`;
 * - lease columns on `image_jobs`.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await database.schema
    .createTable("transcoding_profiles")
    .addColumn("id", "uuid", (column) => column.primaryKey())
    .addColumn("name", "text", (column) => column.notNull())
    .addColumn("kind", "text", (column) => column.notNull())
    .addColumn("base", "text", (column) => column.notNull())
    .addColumn("ladder", "jsonb", (column) => column.notNull())
    .addColumn("encoder", "jsonb", (column) => column.notNull())
    .addColumn("extra_args", sql`text[]`, (column) =>
      column.notNull().defaultTo(sql`'{}'::text[]`),
    )
    .addColumn("is_hidden", "boolean", (column) =>
      column.notNull().defaultTo(false),
    )
    .addColumn("created_by", "uuid", (column) =>
      column.references("users.id").onDelete("set null"),
    )
    .addColumn("created_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addColumn("updated_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addCheckConstraint(
      "transcoding_profiles_kind_valid",
      sql`kind in ('builtin', 'advanced')`,
    )
    .addCheckConstraint(
      "transcoding_profiles_base_valid",
      sql`base in ('coding', 'slides', 'camera', 'high_quality')`,
    )
    .execute();

  for (const profile of BUILTIN_TRANSCODING_PROFILES) {
    await sql`
      insert into transcoding_profiles (id, name, kind, base, ladder, encoder)
      values (
        ${profile.id}::uuid, ${profile.name}, 'builtin', ${profile.base},
        ${JSON.stringify(profile.ladder)}::jsonb,
        ${JSON.stringify(profile.encoder)}::jsonb
      )
      on conflict (id) do nothing
    `.execute(database);
  }

  await database.schema
    .createTable("media_processing_settings")
    .addColumn("id", "boolean", (column) => column.primaryKey().defaultTo(true))
    .addColumn("settings", "jsonb", (column) =>
      column.notNull().defaultTo(sql`'{}'::jsonb`),
    )
    .addColumn("updated_by", "uuid", (column) =>
      column.references("users.id").onDelete("set null"),
    )
    .addColumn("created_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addColumn("updated_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addCheckConstraint("media_processing_settings_single_row", sql`id`)
    .execute();

  await database.schema
    .createTable("media_workers")
    .addColumn("id", "text", (column) => column.primaryKey())
    .addColumn("name", "text", (column) => column.notNull())
    .addColumn("version", "text", (column) => column.notNull())
    .addColumn("ffmpeg_version", "text")
    .addColumn("encoders", sql`text[]`, (column) =>
      column.notNull().defaultTo(sql`'{}'::text[]`),
    )
    .addColumn("hwaccel", sql`text[]`, (column) =>
      column.notNull().defaultTo(sql`'{}'::text[]`),
    )
    .addColumn("tags", sql`text[]`, (column) =>
      column.notNull().defaultTo(sql`'{}'::text[]`),
    )
    .addColumn("concurrency", "integer", (column) =>
      column.notNull().defaultTo(1),
    )
    .addColumn("running_jobs", "integer", (column) =>
      column.notNull().defaultTo(0),
    )
    .addColumn("started_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addColumn("last_seen_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .execute();

  await database.schema
    .alterTable("video_jobs")
    .addColumn("kind", "text", (column) => column.notNull().defaultTo("video"))
    .addColumn("profile_id", "uuid", (column) =>
      column.references("transcoding_profiles.id").onDelete("set null"),
    )
    .addColumn("profile_snapshot", "jsonb")
    .addColumn("lease_expires_at", "timestamptz")
    .addColumn("heartbeat_at", "timestamptz")
    .addColumn("stage", "text")
    .addColumn("error_code", "text")
    .addColumn("required_tag", "text")
    .execute();
  await sql`alter table video_jobs add constraint video_jobs_kind_valid check (kind in ('video', 'audio'))`.execute(
    database,
  );
  // The worker's claim: oldest queued job first; the sweeper: expired leases.
  await sql`create index if not exists idx_video_jobs_lease on video_jobs (lease_expires_at) where status in ('provisioning', 'processing')`.execute(
    database,
  );

  await database.schema
    .createTable("video_renditions")
    .addColumn("id", "uuid", (column) => column.primaryKey())
    .addColumn("job_id", "uuid", (column) =>
      column.notNull().references("video_jobs.id").onDelete("cascade"),
    )
    .addColumn("quality", "text", (column) => column.notNull())
    .addColumn("status", "text", (column) =>
      column.notNull().defaultTo("pending"),
    )
    .addColumn("playlist_path", "text")
    .addColumn("bitrate_kbps", "integer")
    .addColumn("width", "integer")
    .addColumn("height", "integer")
    .addColumn("error_code", "text")
    .addColumn("completed_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addColumn("updated_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`CURRENT_TIMESTAMP`),
    )
    .addUniqueConstraint("video_renditions_job_quality_unique", [
      "job_id",
      "quality",
    ])
    .addCheckConstraint(
      "video_renditions_status_valid",
      sql`status in ('pending', 'processing', 'ready', 'failed', 'not_applicable')`,
    )
    .execute();

  await database.schema
    .alterTable("image_jobs")
    .addColumn("worker_id", "text")
    .addColumn("lease_expires_at", "timestamptz")
    .addColumn("max_attempts", "integer", (column) =>
      column.notNull().defaultTo(3),
    )
    .execute();
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await database.schema
    .alterTable("image_jobs")
    .dropColumn("worker_id")
    .dropColumn("lease_expires_at")
    .dropColumn("max_attempts")
    .execute();
  await database.schema.dropTable("video_renditions").ifExists().execute();
  await sql`drop index if exists idx_video_jobs_lease`.execute(database);
  await sql`alter table video_jobs drop constraint if exists video_jobs_kind_valid`.execute(
    database,
  );
  await database.schema
    .alterTable("video_jobs")
    .dropColumn("kind")
    .dropColumn("profile_id")
    .dropColumn("profile_snapshot")
    .dropColumn("lease_expires_at")
    .dropColumn("heartbeat_at")
    .dropColumn("stage")
    .dropColumn("error_code")
    .dropColumn("required_tag")
    .execute();
  await database.schema.dropTable("media_workers").ifExists().execute();
  await database.schema
    .dropTable("media_processing_settings")
    .ifExists()
    .execute();
  await database.schema.dropTable("transcoding_profiles").ifExists().execute();
}
