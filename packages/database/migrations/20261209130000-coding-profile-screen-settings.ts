import { sql, type Kysely } from "kysely";

const CODING_PROFILE_ID = "6c0d1a10-0000-4000-8000-000000000001";

/**
 * The built-in "Coding / screen" profile encodes screen recordings at
 * 25 fps with x264 veryslow, CRF 24, a keyframe every 6 s (6 s segments)
 * and mono 64 kb/s audio. Which qualities are turned on is kept.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    update transcoding_profiles
    set encoder = encoder || ${JSON.stringify({
      crf: 24,
      preset: "veryslow",
      fpsCap: 25,
      keyframeIntervalSeconds: 6,
      segmentSeconds: 6,
      audioChannels: "mono",
    })}::jsonb,
      ladder = (
        select jsonb_agg(
          rung || '{"audioBitrateKbps": 64}'::jsonb order by position
        )
        from jsonb_array_elements(ladder) with ordinality as rungs(rung, position)
      ),
      updated_at = current_timestamp
    where id = ${CODING_PROFILE_ID}::uuid and kind = 'builtin'
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    update transcoding_profiles
    set encoder = encoder || ${JSON.stringify({
      crf: 23,
      preset: "veryfast",
      fpsCap: 30,
      keyframeIntervalSeconds: 2,
      segmentSeconds: 2,
      audioChannels: "mono",
    })}::jsonb,
      ladder = (
        select jsonb_agg(
          rung || '{"audioBitrateKbps": 96}'::jsonb order by position
        )
        from jsonb_array_elements(ladder) with ordinality as rungs(rung, position)
      ),
      updated_at = current_timestamp
    where id = ${CODING_PROFILE_ID}::uuid and kind = 'builtin'
  `.execute(database);
}
