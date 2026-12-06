import { sql, type Kysely } from "kysely";

/**
 * A small bubble picture for photos, videos and PDFs (`preview_*`), made by
 * the sending browser at 576 px wide. `preview_state` separates a file from
 * before previews (`none`: the chat reads the file, as before) from one
 * whose preview is ready, or could not be stored (`failed`: the chat shows
 * the kind's icon instead of downloading the whole file).
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table chat_uploads
      add column if not exists preview_storage_key text,
      add column if not exists preview_size_bytes bigint,
      add column if not exists preview_mime_type text,
      add column if not exists preview_state text not null default 'none'
  `.execute(database);
  await sql`
    do $$
    begin
      if not exists (
        select 1 from pg_constraint
        where conname = 'chat_uploads_preview_state_valid'
      ) then
        alter table chat_uploads
          add constraint chat_uploads_preview_state_valid
          check (preview_state in ('none', 'pending', 'ready', 'failed'));
      end if;
    end
    $$;
  `.execute(database);

  // A preview takes space too: count it while it is (or may be) stored.
  await sql`
    drop function if exists storage_chat_upload_bytes(
      boolean, boolean, text, timestamptz, bigint
    )
  `.execute(database);
  await sql`
    create or replace function storage_chat_upload_bytes(
      p_is_copy boolean, p_message_deleted boolean, p_status text,
      p_created_at timestamptz, p_size bigint,
      p_preview_size bigint, p_preview_state text
    )
    returns bigint
    language sql
    stable
    as $fn$
      select case
        when not p_is_copy and not p_message_deleted
          and (p_status = 'attached' or p_created_at > now() - interval '1 day')
        then p_size + case
          when p_preview_state in ('pending', 'ready')
          then coalesce(p_preview_size, 0) else 0
        end
        else 0
      end
    $fn$
  `.execute(database);

  // The chat table's trigger calls it with the preview columns.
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
            select n.owner_id, sum(storage_chat_upload_bytes(
              n.is_copy, n.message_deleted, n.status, n.created_at, n.size_bytes,
              n.preview_size_bytes, n.preview_state
            ))::bigint as bytes
            from new_rows n group by n.owner_id
          ) changed
          where bytes <> 0;
      elsif tg_op = 'DELETE' then
        select array_agg(owner_id order by owner_id), array_agg(bytes order by owner_id)
          into v_users, v_deltas
          from (
            select o.owner_id, -sum(storage_chat_upload_bytes(
              o.is_copy, o.message_deleted, o.status, o.created_at, o.size_bytes,
              o.preview_size_bytes, o.preview_state
            ))::bigint as bytes
            from old_rows o group by o.owner_id
          ) changed
          where bytes <> 0;
      else
        select array_agg(owner_id order by owner_id), array_agg(bytes order by owner_id)
          into v_users, v_deltas
          from (
            select owner_id, sum(bytes)::bigint as bytes
            from (
              select n.owner_id, storage_chat_upload_bytes(
                n.is_copy, n.message_deleted, n.status, n.created_at, n.size_bytes,
                n.preview_size_bytes, n.preview_state
              ) as bytes from new_rows n
              union all
              select o.owner_id, -storage_chat_upload_bytes(
                o.is_copy, o.message_deleted, o.status, o.created_at, o.size_bytes,
                o.preview_size_bytes, o.preview_state
              ) from old_rows o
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

  // The recount uses the same rule.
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
              select storage_chat_upload_bytes(
                c.is_copy, c.message_deleted, c.status, c.created_at,
                c.size_bytes, c.preview_size_bytes, c.preview_state
              ) as b
              from chat_uploads c where c.owner_id = ids.id
              union all
              select storage_learning_attachment_bytes(
                l.status, l.created_at, l.file_size
              )
              from learning_attachments l where l.owner_id = ids.id
              union all
              select storage_support_attachment_bytes(
                t.ticket_id, t.message_id, t.created_at, t.file_size
              )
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

  // Everyone's count now includes previews (none exist yet, so no change).
  await sql`
    select count(*) from storage_recount(array(select user_id from user_storage))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  // Back to counting only the file itself.
  await sql`
    drop function if exists storage_chat_upload_bytes(
      boolean, boolean, text, timestamptz, bigint, bigint, text
    )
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
            select n.owner_id, sum(storage_chat_upload_bytes(
              n.is_copy, n.message_deleted, n.status, n.created_at, n.size_bytes
            ))::bigint as bytes
            from new_rows n group by n.owner_id
          ) changed
          where bytes <> 0;
      elsif tg_op = 'DELETE' then
        select array_agg(owner_id order by owner_id), array_agg(bytes order by owner_id)
          into v_users, v_deltas
          from (
            select o.owner_id, -sum(storage_chat_upload_bytes(
              o.is_copy, o.message_deleted, o.status, o.created_at, o.size_bytes
            ))::bigint as bytes
            from old_rows o group by o.owner_id
          ) changed
          where bytes <> 0;
      else
        select array_agg(owner_id order by owner_id), array_agg(bytes order by owner_id)
          into v_users, v_deltas
          from (
            select owner_id, sum(bytes)::bigint as bytes
            from (
              select n.owner_id, storage_chat_upload_bytes(
                n.is_copy, n.message_deleted, n.status, n.created_at, n.size_bytes
              ) as bytes from new_rows n
              union all
              select o.owner_id, -storage_chat_upload_bytes(
                o.is_copy, o.message_deleted, o.status, o.created_at, o.size_bytes
              ) from old_rows o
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
              select storage_chat_upload_bytes(
                c.is_copy, c.message_deleted, c.status, c.created_at, c.size_bytes
              ) as b
              from chat_uploads c where c.owner_id = ids.id
              union all
              select storage_learning_attachment_bytes(
                l.status, l.created_at, l.file_size
              )
              from learning_attachments l where l.owner_id = ids.id
              union all
              select storage_support_attachment_bytes(
                t.ticket_id, t.message_id, t.created_at, t.file_size
              )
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
  await sql`
    alter table chat_uploads
      drop constraint if exists chat_uploads_preview_state_valid,
      drop column if exists preview_storage_key,
      drop column if exists preview_size_bytes,
      drop column if exists preview_mime_type,
      drop column if exists preview_state
  `.execute(database);
  await sql`
    select count(*) from storage_recount(array(select user_id from user_storage))
  `.execute(database);
}
