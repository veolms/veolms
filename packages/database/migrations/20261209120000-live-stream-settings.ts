import { sql, type Kysely } from "kysely";

/**
 * How a live class reaches the learners who watch instead of joining the
 * call (9 Dec 2026). Both can be changed by the host during the class.
 *
 * - `live_stream_mode`: 'low-delay' (2 s pieces, about 6 s behind the
 *   call) or 'standard' (6 s pieces, about 20 s behind; a third of the
 *   storage writes and stream requests, so cheaper at scale).
 * - `live_record`: keep a replay. Off: the stream runs only while someone
 *   is watching it, and nothing is kept after the class.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table workshop_sessions
      add column live_stream_mode text not null default 'low-delay'
        check (live_stream_mode in ('low-delay', 'standard')),
      add column live_record boolean not null default true
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table workshop_sessions
      drop column if exists live_record,
      drop column if exists live_stream_mode
  `.execute(database);
}
