import { sql, type Kysely } from "kysely";

/**
 * Tracks forward cards posted in chat so a chat's open task count and
 * `/tasks?room=...` list include tasks forwarded into that chat.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists task_forward_cards (
      task_id bigint not null references tasks (id) on delete cascade,
      room_id uuid not null,
      message_seq bigint not null,
      created_at timestamptz not null default current_timestamp,
      primary key (task_id, room_id),
      constraint task_forward_cards_message_fk
        foreign key (room_id, message_seq)
        references chat_messages (room_id, seq) on delete cascade
    )
  `.execute(database);

  await sql`
    create index if not exists task_forward_cards_room_idx
      on task_forward_cards (room_id)
  `.execute(database);

  await sql`
    insert into task_forward_cards (task_id, room_id, message_seq, created_at)
    select distinct on (t.id, m.room_id)
      t.id,
      m.room_id,
      m.seq,
      m.created_at
    from chat_messages as m
    inner join tasks as t
      on t.id = (
        case
          when m.body ~ '^Task #([0-9]+) forwarded to you: '
            then substring(m.body from '^Task #([0-9]+) forwarded to you: ')::bigint
        end
      )
    where m.kind = 'text'
      and m.deleted_at is null
      and m.body ~ '^Task #([0-9]+) forwarded to you: '
    order by t.id, m.room_id, m.seq desc
    on conflict (task_id, room_id) do update
      set message_seq = greatest(task_forward_cards.message_seq, excluded.message_seq)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists task_forward_cards`.execute(database);
}
