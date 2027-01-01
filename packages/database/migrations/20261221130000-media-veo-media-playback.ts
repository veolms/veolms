import { sql, type Kysely } from "kysely";

/**
 * Where a Veo Media video's current revision is (21 Dec 2026): its folder,
 * revision number and manifests, so playback links are signed here instead
 * of asking Veo Media on every play. Null until a webhook or the first play
 * learns it.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table media_assets add column if not exists veo_media_playback jsonb null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table media_assets drop column if exists veo_media_playback
  `.execute(database);
}
