import { sql, type Kysely } from "kysely";

/**
 * The Veo Media video a lesson video was uploaded to (21 Dec 2026), when
 * VEO_MEDIA_API_URL is set: Veo Media holds, encodes and serves it, and its
 * webhooks name it by this id. Null for every file kept in our own storage.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table media_assets add column if not exists veo_media_video_id text null
  `.execute(database);
  await sql`
    create unique index if not exists media_assets_veo_media_video_id_key
      on media_assets (veo_media_video_id)
      where veo_media_video_id is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    drop index if exists media_assets_veo_media_video_id_key
  `.execute(database);
  await sql`
    alter table media_assets drop column if exists veo_media_video_id
  `.execute(database);
}
