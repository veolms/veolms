import { sql, type Kysely, type RawBuilder } from "kysely";

/**
 * Files without a caption are not "the same message several times".
 *
 * `chat_send` refuses a learner's third message with the same text within a
 * minute. A voice message, photo or document sent without a caption has an
 * empty text, so the third one in a row was refused as a repeat. An empty text
 * no longer counts; repeated words, captions and every other limit (slow mode,
 * a request's single message) stay exactly as they were.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await replaceChatSend(database, sql`p_body <> '' and recent.body = p_body`);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await replaceChatSend(database, sql`recent.body = p_body`);
}

/**
 * The function of 20261108100000-create-chat, unchanged but for `isRepeat`:
 * when one of the sender's last five messages counts as the same.
 */
async function replaceChatSend(
  database: Kysely<unknown>,
  isRepeat: RawBuilder<unknown>,
): Promise<void> {
  await sql`
    create or replace function chat_send(
      p_room uuid,
      p_id uuid,
      p_sender uuid,
      p_sender_role text,
      p_client uuid,
      p_kind text,
      p_body text,
      p_reply_to bigint,
      p_mentions uuid[],
      p_mention_all boolean,
      p_exempt_limits boolean,
      p_max_before_accept integer,
      p_attachments jsonb
    )
    returns table (
      outcome text,
      message_id uuid,
      message_seq bigint,
      message_event_seq bigint,
      message_created_at timestamptz,
      wait_seconds integer
    )
    language plpgsql
    as $fn$
    declare
      v_room chat_rooms%rowtype;
      v_existing chat_messages%rowtype;
      v_last_at timestamptz;
      v_count integer;
      v_reply bigint := p_reply_to;
    begin
      select * into v_room from chat_rooms where id = p_room for update;
      if not found then
        return query select 'room_missing'::text, null::uuid, null::bigint, null::bigint, null::timestamptz, null::integer;
        return;
      end if;

      if p_client is not null then
        select * into v_existing from chat_messages
          where room_id = p_room and sender_id = p_sender and client_id = p_client;
        if found then
          return query select 'duplicate'::text, v_existing.id, v_existing.seq,
            v_existing.version_seq, v_existing.created_at, null::integer;
          return;
        end if;
      end if;

      if v_room.status <> 'active' then
        return query select 'locked'::text, null::uuid, null::bigint, null::bigint, null::timestamptz, null::integer;
        return;
      end if;

      if not p_exempt_limits then
        if v_room.slow_mode_seconds > 0 then
          select created_at into v_last_at from chat_messages
            where room_id = p_room and sender_id = p_sender
            order by seq desc limit 1;
          if v_last_at is not null
             and v_last_at > now() - make_interval(secs => v_room.slow_mode_seconds) then
            return query select 'slow_mode'::text, null::uuid, null::bigint, null::bigint, null::timestamptz,
              greatest(1, ceil(extract(epoch from (v_last_at + make_interval(secs => v_room.slow_mode_seconds) - now())))::integer);
            return;
          end if;
        end if;

        select count(*) into v_count from (
          select body, created_at from chat_messages
            where room_id = p_room and sender_id = p_sender
            order by seq desc limit 5
        ) recent
        where ${isRepeat} and recent.created_at > now() - interval '1 minute';
        if v_count >= 2 then
          return query select 'repeated'::text, null::uuid, null::bigint, null::bigint, null::timestamptz, null::integer;
          return;
        end if;
      end if;

      if p_max_before_accept is not null then
        select count(*) into v_count from chat_messages
          where room_id = p_room and sender_id = p_sender;
        if v_count >= p_max_before_accept then
          return query select 'awaiting_accept'::text, null::uuid, null::bigint, null::bigint, null::timestamptz, null::integer;
          return;
        end if;
      end if;

      if v_reply is not null and not exists (
        select 1 from chat_messages where room_id = p_room and seq = v_reply
      ) then
        v_reply := null;
      end if;

      update chat_rooms
        set last_seq = last_seq + 1,
            last_event_seq = last_event_seq + 1,
            last_message_at = now()
        where id = p_room
        returning * into v_room;

      insert into chat_messages (
        room_id, seq, id, version_seq, sender_id, sender_role, kind, body,
        reply_to_seq, mentions, mention_all, client_id, attachments
      ) values (
        p_room, v_room.last_seq, p_id, v_room.last_event_seq, p_sender,
        p_sender_role, p_kind, p_body, v_reply, coalesce(p_mentions, '{}'),
        coalesce(p_mention_all, false), p_client, coalesce(p_attachments, '[]'::jsonb)
      );

      return query select 'sent'::text, p_id, v_room.last_seq,
        v_room.last_event_seq, now(), null::integer;
    end;
    $fn$
  `.execute(database);
}
