import { sql, type Kysely } from "kysely";

/**
 * Send later in chat (`/schedule`).
 *
 * - `chat_scheduled_messages`: one row per message that waits. It is deleted
 *   in the same transaction that saves the sent message, so a row that is
 *   still here was not sent.
 * - `chat_uploads.status` "waiting": files of such a message. They count in
 *   the sender's storage space, and the clean-up of unsent files leaves
 *   them alone.
 * - `chat_settings.max_scheduled_per_person`: how many may wait per person.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists chat_scheduled_messages (
      id uuid primary key default gen_random_uuid(),
      sender_id uuid not null references users (id) on delete cascade,
      room_id uuid not null references chat_rooms (id) on delete cascade,
      -- Used at every try, so a second try is never a second message.
      client_id uuid not null,
      body text not null,
      reply_to_seq bigint,
      reply_to_room_id uuid,
      mentions uuid[] not null default '{}'::uuid[],
      mention_all boolean not null default false,
      attachment_ids uuid[] not null default '{}'::uuid[],
      send_at timestamptz not null,
      -- When the job looks at it next: send_at, later after a short fault.
      next_try_at timestamptz not null,
      claim_token uuid,
      claimed_until timestamptz,
      -- Why it can't be sent; it stays in the list until the sender acts.
      failed_code text,
      -- New files are still going up: not sent before this.
      held_until timestamptz,
      -- Deleted a moment ago (Undo); the job takes it away for good.
      deleted_at timestamptz,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      constraint chat_scheduled_messages_client unique (sender_id, client_id)
    )
  `.execute(database);
  await sql`
    create index if not exists chat_scheduled_messages_due
      on chat_scheduled_messages (next_try_at)
      where deleted_at is null and failed_code is null
  `.execute(database);
  await sql`
    create index if not exists chat_scheduled_messages_deleted
      on chat_scheduled_messages (deleted_at)
      where deleted_at is not null
  `.execute(database);
  await sql`
    create index if not exists chat_scheduled_messages_room
      on chat_scheduled_messages (room_id)
  `.execute(database);

  await sql`
    alter table chat_uploads
      drop constraint if exists chat_uploads_status_valid,
      add constraint chat_uploads_status_valid
        check (status in ('pending', 'ready', 'waiting', 'attached'))
  `.execute(database);
  await sql`
    create or replace function storage_chat_upload_bytes(
      p_is_copy boolean, p_message_deleted boolean, p_status text,
      p_created_at timestamptz, p_size bigint
    )
    returns bigint
    language sql
    stable
    as $fn$
      select case
        when not p_is_copy and not p_message_deleted
          and (p_status in ('attached', 'waiting')
            or p_created_at > now() - interval '1 day')
        then p_size else 0
      end
    $fn$
  `.execute(database);

  await sql`
    alter table chat_settings
      add column if not exists max_scheduled_per_person integer not null default 10
  `.execute(database);
  await sql`
    alter table chat_settings
      drop constraint if exists chat_settings_scheduled_range,
      add constraint chat_settings_scheduled_range
        check (max_scheduled_per_person between 1 and 100)
  `.execute(database);
}

/** Messages that still wait are lost; their files become unsent uploads. */
export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table chat_settings
      drop constraint if exists chat_settings_scheduled_range,
      drop column if exists max_scheduled_per_person
  `.execute(database);
  await sql`
    update chat_uploads set status = 'ready' where status = 'waiting'
  `.execute(database);
  await sql`
    create or replace function storage_chat_upload_bytes(
      p_is_copy boolean, p_message_deleted boolean, p_status text,
      p_created_at timestamptz, p_size bigint
    )
    returns bigint
    language sql
    stable
    as $fn$
      select case
        when not p_is_copy and not p_message_deleted
          and (p_status = 'attached' or p_created_at > now() - interval '1 day')
        then p_size else 0
      end
    $fn$
  `.execute(database);
  await sql`
    alter table chat_uploads
      drop constraint if exists chat_uploads_status_valid,
      add constraint chat_uploads_status_valid
        check (status in ('pending', 'ready', 'attached'))
  `.execute(database);
  await sql`drop table if exists chat_scheduled_messages`.execute(database);
}
