import { sql, type Kysely } from "kysely";

/**
 * Live classes inside VeoLMS (live-classes/prd-v2/15, 8 Dec 2026).
 *
 * A workshop session can now run on our own live server (LiveKit) instead
 * of an outside meeting link:
 * - `workshop_sessions.delivery`: 'external' (the meeting link, as before)
 *   or 'live' (our own room).
 * - `live_seat_cap`: how many may be on the live call (camera/mic). Null:
 *   the school default (LIVE_DEFAULT_SEAT_CAP). Everyone above it watches
 *   the stream and may ask to join.
 * - `live_state`, `live_node`, `live_room`, `live_started_at`,
 *   `live_ended_at`, `live_egress_id`, `live_stream_prefix`,
 *   `live_peak_participants`: the running room, set by the API.
 * - `live_attendance`: one row per join (live seat or viewer), closed on
 *   leave, for the registrants table and reports.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table workshop_sessions
      add column delivery text not null default 'external'
        check (delivery in ('external', 'live')),
      add column live_seat_cap integer
        check (live_seat_cap is null or (live_seat_cap between 1 and 1000)),
      add column live_state text not null default 'idle'
        check (live_state in ('idle', 'live', 'ended')),
      add column live_node text,
      add column live_room text,
      add column live_started_at timestamptz,
      add column live_ended_at timestamptz,
      add column live_egress_id text,
      add column live_stream_prefix text,
      add column live_peak_participants integer not null default 0
  `.execute(database);

  await sql`
    create table live_attendance (
      id uuid primary key default gen_random_uuid(),
      session_id uuid not null references workshop_sessions(id) on delete cascade,
      user_id uuid not null references users(id) on delete cascade,
      seat text not null check (seat in ('live', 'viewer')),
      role text not null check (role in ('host', 'cohost', 'participant')),
      identity text not null,
      joined_at timestamptz not null default now(),
      left_at timestamptz
    )
  `.execute(database);
  await sql`
    create index live_attendance_session_user_idx
      on live_attendance (session_id, user_id, joined_at desc)
  `.execute(database);
  await sql`
    create index live_attendance_open_idx
      on live_attendance (session_id) where left_at is null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists live_attendance`.execute(database);
  await sql`
    alter table workshop_sessions
      drop column if exists live_peak_participants,
      drop column if exists live_stream_prefix,
      drop column if exists live_egress_id,
      drop column if exists live_ended_at,
      drop column if exists live_started_at,
      drop column if exists live_room,
      drop column if exists live_node,
      drop column if exists live_state,
      drop column if exists live_seat_cap,
      drop column if exists delivery
  `.execute(database);
}
