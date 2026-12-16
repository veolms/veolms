import { sql, type Kysely } from "kysely";

/**
 * Speak to text in chat (staff only; plan "Chat Speak-to-Text", 9 Dec 2026).
 *
 * - `chat_settings`: on/off, minutes per staff member per 24 hours, and the
 *   names the speech service should spell right (ProCodrr, Claude…).
 * - `chat_speech_usage`: one row per converted part (no audio, no text):
 *   counts the daily allowance and shows cost.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table chat_settings
      add column if not exists speech_to_text_enabled boolean not null default true,
      add column if not exists speech_minutes_per_day integer not null default 60,
      add column if not exists speech_keyterms text[] not null default '{}'::text[]
  `.execute(database);
  await sql`
    alter table chat_settings
      drop constraint if exists chat_settings_speech_minutes_range,
      add constraint chat_settings_speech_minutes_range
        check (speech_minutes_per_day between 0 and 1440)
  `.execute(database);

  await sql`
    create table if not exists chat_speech_usage (
      id bigserial primary key,
      user_id uuid not null references users (id) on delete cascade,
      output text not null,
      seconds real not null,
      ok boolean not null,
      error text,
      duration_ms integer not null,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists chat_speech_usage_user_time
      on chat_speech_usage (user_id, created_at desc)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists chat_speech_usage`.execute(database);
  await sql`
    alter table chat_settings
      drop constraint if exists chat_settings_speech_minutes_range,
      drop column if exists speech_keyterms,
      drop column if exists speech_minutes_per_day,
      drop column if exists speech_to_text_enabled
  `.execute(database);
}
