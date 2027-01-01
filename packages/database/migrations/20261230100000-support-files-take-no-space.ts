import { sql, type Kysely } from "kysely";

/**
 * Files sent to support take none of a learner's storage space: a learner
 * with no space left must still be able to show the team what is wrong.
 *
 * - `support_attachments` count as 0 bytes.
 * - `chat_uploads.storage_exempt`: files sent in a person's own chat with
 *   the Veo Agent, which is where most reports start. The API sets it when
 *   the upload begins; the ones already there are marked here.
 *
 * Replaces the counting functions of 20261123150000. Nobody is recounted
 * here: that locks every `user_storage` row, which an upload under way holds
 * while it waits for `chat_uploads`. Until the API's own recount of everyone,
 * two minutes after it starts, a count is only too high, and an upload is
 * never refused before that person is counted again.
 * The older five-argument `storage_chat_upload_bytes` stays, so an API still
 * running the previous version keeps working while this one starts.
 */

/** The Veo Agent's account (20261219120000). */
const VEO_AGENT_USER_ID = "00000000-0000-4000-a000-000000000002";

const chatBytes = (row: string, exempt: boolean) =>
  `storage_chat_upload_bytes(${row}.is_copy, ${row}.message_deleted, ${row}.status, ${row}.created_at, ${row}.size_bytes${exempt ? `, ${row}.storage_exempt` : ""})`;

async function setChatCounting(database: Kysely<unknown>, exempt: boolean) {
  const newBytes = sql.raw(chatBytes("n", exempt));
  const oldBytes = sql.raw(chatBytes("o", exempt));
  await sql`
    create or replace function storage_track_chat_uploads()
    returns trigger
    language plpgsql
    as $fn$
    declare
      v_users uuid[];
      v_deltas bigint[];
    begin
      if tg_op = 'INSERT' then
        select array_agg(owner_id order by owner_id), array_agg(bytes order by owner_id)
          into v_users, v_deltas
          from (
            select n.owner_id, sum(${newBytes})::bigint as bytes
            from new_rows n group by n.owner_id
          ) changed
          where bytes <> 0;
      elsif tg_op = 'DELETE' then
        select array_agg(owner_id order by owner_id), array_agg(bytes order by owner_id)
          into v_users, v_deltas
          from (
            select o.owner_id, -sum(${oldBytes})::bigint as bytes
            from old_rows o group by o.owner_id
          ) changed
          where bytes <> 0;
      else
        select array_agg(owner_id order by owner_id), array_agg(bytes order by owner_id)
          into v_users, v_deltas
          from (
            select owner_id, sum(bytes)::bigint as bytes
            from (
              select n.owner_id, ${newBytes} as bytes from new_rows n
              union all
              select o.owner_id, -${oldBytes} from old_rows o
            ) both_sides
            group by owner_id
          ) changed
          where bytes <> 0;
      end if;
      if v_users is not null then
        perform storage_apply(v_users, v_deltas);
      end if;
      return null;
    end;
    $fn$
  `.execute(database);

  await sql`
    create or replace function storage_recount(p_users uuid[])
    returns table (user_id uuid, before_bytes bigint, after_bytes bigint)
    language plpgsql
    as $fn$
    begin
      perform 1 from user_storage s
        where s.user_id = any (p_users)
        order by s.user_id
        for update;
      return query
        with counted as (
          select ids.id, coalesce((
            select sum(b) from (
              select ${sql.raw(chatBytes("c", exempt))} as b
              from chat_uploads c where c.owner_id = ids.id
              union all
              select storage_learning_attachment_bytes(l.status, l.created_at, l.file_size)
              from learning_attachments l where l.owner_id = ids.id
              union all
              select storage_support_attachment_bytes(t.ticket_id, t.message_id, t.created_at, t.file_size)
              from support_attachments t where t.owner_id = ids.id
            ) files
          ), 0)::bigint as bytes
          from unnest(p_users) as ids (id)
        ),
        previous as (
          select s.user_id, s.used_bytes from user_storage s
          where s.user_id = any (p_users)
        ),
        changed as (
          update user_storage s
            set used_bytes = counted.bytes,
                reconciled_at = now(),
                updated_at = case
                  when s.used_bytes <> counted.bytes then now() else s.updated_at
                end
            from counted
            where s.user_id = counted.id
            returning s.user_id, counted.bytes
        )
        select changed.user_id, previous.used_bytes, changed.bytes
        from changed join previous on previous.user_id = changed.user_id;
    end;
    $fn$
  `.execute(database);
}

async function setSupportCounting(database: Kysely<unknown>, counts: boolean) {
  const bytes = counts
    ? sql`case
        when p_ticket_id is not null or p_message_id is not null
          or p_created_at > now() - interval '1 day'
        then p_size else 0
      end`
    : sql`0::bigint`;
  await sql`
    create or replace function storage_support_attachment_bytes(
      p_ticket_id uuid, p_message_id uuid, p_created_at timestamptz,
      p_size bigint
    )
    returns bigint
    language sql
    stable
    as $fn$ select ${bytes} $fn$
  `.execute(database);
}

const recountEveryone = async (database: Kysely<unknown>) =>
  await sql`
    select count(*) from storage_recount(array(select user_id from user_storage))
  `.execute(database);

export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table chat_uploads
      add column if not exists storage_exempt boolean not null default false
  `.execute(database);
  await sql`
    update chat_uploads u set storage_exempt = true
    from chat_rooms r
    where r.id = u.room_id and r.kind = 'direct'
      and u.owner_id <> ${VEO_AGENT_USER_ID}::uuid
      and exists (
        select 1 from chat_members m
        where m.room_id = r.id and m.user_id = ${VEO_AGENT_USER_ID}::uuid
      )
  `.execute(database);
  await sql`
    create or replace function storage_chat_upload_bytes(
      p_is_copy boolean, p_message_deleted boolean, p_status text,
      p_created_at timestamptz, p_size bigint, p_exempt boolean
    )
    returns bigint
    language sql
    stable
    as $fn$
      select case
        when not p_exempt and not p_is_copy and not p_message_deleted
          -- "waiting": held by a message that is sent later (20261231010000).
          and (p_status in ('attached', 'waiting')
            or p_created_at > now() - interval '1 day')
        then p_size else 0
      end
    $fn$
  `.execute(database);
  await setChatCounting(database, true);
  await setSupportCounting(database, false);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await setChatCounting(database, false);
  await setSupportCounting(database, true);
  await sql`drop function if exists storage_chat_upload_bytes(boolean, boolean, text, timestamptz, bigint, boolean)`.execute(
    database,
  );
  await sql`alter table chat_uploads drop column if exists storage_exempt`.execute(
    database,
  );
  // Someone who only ever sent files to support has no row yet.
  await sql`
    insert into user_storage (user_id)
    select owner_id from chat_uploads
    union
    select owner_id from support_attachments
    on conflict (user_id) do nothing
  `.execute(database);
  await recountEveryone(database);
}
