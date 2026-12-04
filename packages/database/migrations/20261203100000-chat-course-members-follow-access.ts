import { sql, type Kysely } from "kysely";

/**
 * Course group members follow course access, in the database itself.
 *
 * A learner used to get their `chat_members` row only when they first
 * opened chat (the chat list or the group). So a group's member count and
 * list showed only the learners who had opened chat, and phone pushes from
 * the group (sent to active members) never reached the others.
 *
 * Access is written by many paths (orders and payment webhooks, free
 * enrollment, admin grants, bundles and linked courses, part-course links,
 * renewals and validity changes, refunds). Rather than call chat from each,
 * two triggers keep the rows in step, in the same transaction as the access
 * change, so a rolled-back order leaves no member behind:
 *
 * - `access_grants`: a grant that becomes live (inserted active, or turned
 *   back to active, or its end date moved into the future) adds the learner
 *   to the course's group, read position at its newest message, as joining
 *   from the app does. One that stops being live (refunded, revoked,
 *   expired) removes their plain member row; helpers and the course's
 *   creator keep theirs.
 * - `chat_rooms`: a course group turned on adds everyone who holds the
 *   course at that moment.
 *
 * Both insert with `on conflict do nothing` on the (room_id, user_id) key,
 * so a member is never added twice. Groups that existed before this are
 * filled by the `chat:backfill-course-members` script, which is run on
 * purpose, not by this migration.
 *
 * A grant whose end date passes without any write stays a member row until
 * the next change; reading and posting still check access every time.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function chat_course_members_follow_grant()
    returns trigger
    language plpgsql
    as $fn$
    declare
      new_live boolean := new.status = 'active'
        and (new.valid_until is null or new.valid_until > now());
      old_live boolean := tg_op = 'UPDATE' and old.status = 'active'
        and (old.valid_until is null or old.valid_until > now());
    begin
      if new_live and not old_live then
        insert into chat_members
          (room_id, user_id, state, room_role, last_read_seq, last_delivered_seq)
        select r.id, new.user_id, 'active', 'member', r.last_seq, r.last_seq
        from chat_rooms r
        join courses c on c.id = r.course_id and c.deleted_at is null
        where r.kind = 'course' and r.course_id = new.course_id
        on conflict (room_id, user_id) do nothing;
      elsif old_live and not new_live then
        delete from chat_members m
        using chat_rooms r, courses c
        where r.id = m.room_id
          and r.kind = 'course'
          and r.course_id = old.course_id
          and c.id = r.course_id
          and c.creator_id is distinct from old.user_id
          and m.user_id = old.user_id
          and m.room_role = 'member';
      end if;
      return null;
    end;
    $fn$
  `.execute(database);
  await sql`
    drop trigger if exists access_grants_chat_members on access_grants
  `.execute(database);
  await sql`
    create trigger access_grants_chat_members
      after insert or update of status, valid_until on access_grants
      for each row
      execute function chat_course_members_follow_grant()
  `.execute(database);

  await sql`
    create or replace function chat_course_room_adds_enrolled()
    returns trigger
    language plpgsql
    as $fn$
    begin
      insert into chat_members
        (room_id, user_id, state, room_role, last_read_seq, last_delivered_seq)
      select new.id, g.user_id, 'active', 'member', new.last_seq, new.last_seq
      from access_grants g
      join users u on u.id = g.user_id and u.is_deleted = false
      where g.course_id = new.course_id
        and g.status = 'active'
        and (g.valid_until is null or g.valid_until > now())
      on conflict (room_id, user_id) do nothing;
      return null;
    end;
    $fn$
  `.execute(database);
  await sql`
    drop trigger if exists chat_rooms_course_members on chat_rooms
  `.execute(database);
  await sql`
    create trigger chat_rooms_course_members
      after insert on chat_rooms
      for each row
      when (new.kind = 'course' and new.course_id is not null)
      execute function chat_course_room_adds_enrolled()
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    drop trigger if exists chat_rooms_course_members on chat_rooms
  `.execute(database);
  await sql`drop function if exists chat_course_room_adds_enrolled()`.execute(
    database,
  );
  await sql`
    drop trigger if exists access_grants_chat_members on access_grants
  `.execute(database);
  await sql`drop function if exists chat_course_members_follow_grant()`.execute(
    database,
  );
}
