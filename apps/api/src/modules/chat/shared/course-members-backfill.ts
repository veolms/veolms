import type { DatabaseExecutor as Executor } from "@veolms/database";
import { sql } from "kysely";

/**
 * Course groups made before members followed access (migration
 * 20261203100000) hold only the learners who had opened chat. These fill
 * them in: every learner with live access to a course whose group exists
 * becomes a member, read position at the group's newest message (no
 * backlog of unread), as joining from the app does.
 */

export interface CourseMembersGap {
  roomId: string;
  courseId: string;
  courseTitle: string;
  /** Learners holding live access now. */
  enrolled: number;
  /** Of those, already members. */
  alreadyMembers: number;
  /** Of those, not members: what `addMissingCourseMembers` adds. */
  toAdd: number;
  /** Plain members with no live access (left alone; reported only). */
  membersWithoutAccess: number;
}

/** A live grant: active, with no end date or one still ahead. */
const liveGrant = sql`g.status = 'active' and (g.valid_until is null or g.valid_until > now())`;

/** Per course group: who is enrolled, who is already in, who is missing. */
export async function listCourseMembersGaps(
  db: Executor,
): Promise<CourseMembersGap[]> {
  const result = await sql<{
    room_id: string;
    course_id: string;
    course_title: string;
    enrolled: string;
    already_members: string;
    members_without_access: string;
  }>`
    select r.id as room_id, c.id as course_id, c.title as course_title,
      (select count(*) from access_grants g
         join users u on u.id = g.user_id and u.is_deleted = false
         where g.course_id = c.id and ${liveGrant}) as enrolled,
      (select count(*) from access_grants g
         join users u on u.id = g.user_id and u.is_deleted = false
         join chat_members m on m.room_id = r.id and m.user_id = g.user_id
         where g.course_id = c.id and ${liveGrant}) as already_members,
      (select count(*) from chat_members m
         where m.room_id = r.id and m.room_role = 'member'
           and m.user_id <> c.creator_id
           and not exists (
             select 1 from access_grants g
             where g.user_id = m.user_id and g.course_id = c.id and ${liveGrant}
           )) as members_without_access
    from chat_rooms r
    join courses c on c.id = r.course_id and c.deleted_at is null
    where r.kind = 'course'
    order by c.title, c.id
  `.execute(db);
  return result.rows.map((row) => {
    const enrolled = Number(row.enrolled);
    const alreadyMembers = Number(row.already_members);
    return {
      roomId: row.room_id,
      courseId: row.course_id,
      courseTitle: row.course_title,
      enrolled,
      alreadyMembers,
      toAdd: enrolled - alreadyMembers,
      membersWithoutAccess: Number(row.members_without_access),
    };
  });
}

/**
 * Adds every missing member. Safe to run any number of times: an existing
 * row (whatever its state) is never touched. Returns rows added per room.
 */
export async function addMissingCourseMembers(
  db: Executor,
): Promise<Map<string, number>> {
  const result = await sql<{ room_id: string; added: string }>`
    with added as (
      insert into chat_members
        (room_id, user_id, state, room_role, last_read_seq, last_delivered_seq)
      select r.id, g.user_id, 'active', 'member', r.last_seq, r.last_seq
      from chat_rooms r
      join courses c on c.id = r.course_id and c.deleted_at is null
      join access_grants g on g.course_id = c.id and ${liveGrant}
      join users u on u.id = g.user_id and u.is_deleted = false
      where r.kind = 'course'
      on conflict (room_id, user_id) do nothing
      returning room_id
    )
    select room_id, count(*) as added from added group by room_id
  `.execute(db);
  return new Map(result.rows.map((row) => [row.room_id, Number(row.added)]));
}
