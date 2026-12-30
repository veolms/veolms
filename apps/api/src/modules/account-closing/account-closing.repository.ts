import {
  ASSISTANT_USER_IDS,
  SYSTEM_NOTICES_USER_ID,
  type DatabaseExecutor,
} from "@veolms/database";
import { sql } from "kysely";

export async function findDeactivation(
  database: DatabaseExecutor,
  userId: string,
) {
  return await database
    .selectFrom("account_deactivations as d")
    .leftJoin("users as staff", "staff.id", "d.deactivated_by")
    .select(["d.created_at", "d.reason", "staff.display_name as by_name"])
    .where("d.user_id", "=", userId)
    .executeTakeFirst();
}

export async function saveDeactivation(
  database: DatabaseExecutor,
  input: { userId: string; staffId: string; reason: string | null },
): Promise<void> {
  await database
    .updateTable("users")
    .set({ is_deleted: true, updated_at: new Date() })
    .where("id", "=", input.userId)
    .execute();
  await database
    .insertInto("account_deactivations")
    .values({
      user_id: input.userId,
      deactivated_by: input.staffId,
      reason: input.reason,
    })
    .onConflict((conflict) => conflict.column("user_id").doNothing())
    .execute();
}

export async function reopenAccount(
  database: DatabaseExecutor,
  userId: string,
): Promise<void> {
  await database
    .updateTable("users")
    .set({ is_deleted: false, updated_at: new Date() })
    .where("id", "=", userId)
    .execute();
  await database
    .deleteFrom("account_deactivations")
    .where("user_id", "=", userId)
    .execute();
  // Course chats made meanwhile left the closed account out.
  await sql`
    insert into chat_members
      (room_id, user_id, state, room_role, last_read_seq, last_delivered_seq)
    select r.id, g.user_id, 'active', 'member', r.last_seq, r.last_seq
    from access_grants g
    join chat_rooms r on r.course_id = g.course_id and r.kind = 'course'
    join courses c on c.id = g.course_id and c.deleted_at is null
    where g.user_id = ${userId} and g.status = 'active'
      and (g.valid_until is null or g.valid_until > now())
    on conflict (room_id, user_id) do nothing
  `.execute(database);
}

/** The accounts the platform itself writes with. */
export const assistantAndNoticesIds: readonly string[] = [
  ...ASSISTANT_USER_IDS,
  SYSTEM_NOTICES_USER_ID,
];

export function isOwnAccount(userId: string): boolean {
  return assistantAndNoticesIds.includes(userId);
}

/**
 * Whether the person is, or holds a login of, the team: any role beside
 * student (role grants run out, but a role is taken away before an account
 * is closed), a TA account, or the learner a TA account belongs to.
 */
export async function isOnTeam(
  database: DatabaseExecutor,
  userId: string,
): Promise<boolean> {
  const result = await sql<{ on_team: boolean }>`
    select (
      exists (
        select 1 from user_roles x join roles r on r.id = x.role_id
        where x.user_id = ${userId} and lower(r.name) <> 'student'
      )
      or exists (
        select 1 from role_assignments x join roles r on r.id = x.role_id
        where x.user_id = ${userId} and lower(r.name) <> 'student'
      )
      or exists (
        select 1 from ta_accounts
        where user_id = ${userId} or main_user_id = ${userId}
      )
    ) as on_team
  `.execute(database);
  return result.rows[0]!.on_team;
}
