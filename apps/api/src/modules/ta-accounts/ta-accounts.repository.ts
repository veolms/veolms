import {
  TA_ROLE_ID,
  type DatabaseExecutor as Executor,
  type Json,
  type TaAccountStatus,
} from "@veolms/database";
import { sql, type SqlBool } from "kysely";

/**
 * TA accounts (`ta_accounts`) and the staff audit log
 * (`staff_audit_events`). The person columns come from `users`, read only,
 * apart from the TA's own name and picture, which are the admin's to set
 * (a TA account cannot edit its profile).
 */

export interface TaAccountRow {
  user_id: string;
  username: string;
  display_name: string;
  email: string | null;
  avatar_data_url: string | null;
  team_title: string | null;
  is_deleted: boolean;
  status: TaAccountStatus;
  main_user_id: string | null;
  main_username: string | null;
  main_display_name: string | null;
  main_email: string | null;
  main_avatar_data_url: string | null;
  main_is_deleted: boolean | null;
  created_at: Date;
  last_sign_in_at: Date | null;
}

function selectAccounts(database: Executor) {
  return database
    .selectFrom("ta_accounts as ta")
    .innerJoin("users as u", "u.id", "ta.user_id")
    .leftJoin("users as m", "m.id", "ta.main_user_id")
    .select([
      "ta.user_id",
      "u.username",
      "u.display_name",
      "u.email",
      "u.avatar_data_url",
      "u.team_title",
      "u.is_deleted",
      "ta.status",
      "ta.main_user_id",
      "m.username as main_username",
      "m.display_name as main_display_name",
      "m.email as main_email",
      "m.avatar_data_url as main_avatar_data_url",
      "m.is_deleted as main_is_deleted",
      "ta.created_at",
      sql<Date | null>`(
        select max(e.created_at) from staff_audit_events e
        where e.subject_user_id = ta.user_id and e.action = 'sign_in.succeeded'
      )`.as("last_sign_in_at"),
    ]);
}

export async function findTaAccount(
  database: Executor,
  userId: string,
): Promise<TaAccountRow | undefined> {
  return await selectAccounts(database)
    .where("ta.user_id", "=", userId)
    .executeTakeFirst();
}

export async function findTaAccountByMain(
  database: Executor,
  mainUserId: string,
): Promise<TaAccountRow | undefined> {
  return await selectAccounts(database)
    .where("ta.main_user_id", "=", mainUserId)
    .where("u.is_deleted", "=", false)
    .executeTakeFirst();
}

/** Live TA accounts, newest first. */
export async function listTaAccounts(
  database: Executor,
): Promise<TaAccountRow[]> {
  return await selectAccounts(database)
    .where("u.is_deleted", "=", false)
    .orderBy("ta.created_at", "desc")
    .execute();
}

/** Whether the account is a TA account (live or not). One indexed read. */
export async function isTaAccount(
  database: Executor,
  userId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("ta_accounts")
    .select("user_id")
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return Boolean(row);
}

/** Of these users, the ones that are TA accounts. */
export async function filterTaAccounts(
  database: Executor,
  userIds: readonly string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await database
    .selectFrom("ta_accounts")
    .select("user_id")
    .where("user_id", "in", userIds)
    .execute();
  return rows.map((row) => row.user_id);
}

/** The account a sign-in address belongs to, if it is a TA account. */
export async function findTaAccountByEmail(
  database: Executor,
  email: string,
): Promise<TaAccountRow | undefined> {
  return await selectAccounts(database)
    .where(sql<SqlBool>`lower(u.email) = lower(${email})`)
    .executeTakeFirst();
}

export async function insertTaAccount(
  database: Executor,
  row: { userId: string; mainUserId: string; createdBy: string },
): Promise<void> {
  await database
    .insertInto("ta_accounts")
    .values({
      user_id: row.userId,
      main_user_id: row.mainUserId,
      created_by: row.createdBy,
    })
    .execute();
}

export async function updateTaAccount(
  database: Executor,
  userId: string,
  changes: { mainUserId?: string | null; status?: TaAccountStatus },
): Promise<void> {
  await database
    .updateTable("ta_accounts")
    .set({
      ...(changes.mainUserId !== undefined
        ? { main_user_id: changes.mainUserId }
        : {}),
      ...(changes.status ? { status: changes.status } : {}),
      updated_at: new Date(),
    })
    .where("user_id", "=", userId)
    .execute();
}

export async function deleteTaAccount(
  database: Executor,
  userId: string,
): Promise<void> {
  await database
    .deleteFrom("ta_accounts")
    .where("user_id", "=", userId)
    .execute();
}

/** The TA's name and picture: set by the admin (the TA cannot). */
export async function setTaProfile(
  database: Executor,
  userId: string,
  profile: {
    displayName?: string;
    avatarUrl?: string | null;
    teamTitle?: string;
  },
): Promise<void> {
  if (
    profile.displayName === undefined &&
    profile.avatarUrl === undefined &&
    profile.teamTitle === undefined
  ) {
    return;
  }
  await database
    .updateTable("users")
    .set({
      ...(profile.displayName !== undefined
        ? { display_name: profile.displayName }
        : {}),
      ...(profile.avatarUrl !== undefined
        ? { avatar_data_url: profile.avatarUrl }
        : {}),
      ...(profile.teamTitle !== undefined
        ? { team_title: profile.teamTitle }
        : {}),
      updated_at: new Date(),
    })
    .where("id", "=", userId)
    .execute();
}

export interface PersonRow {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  email_verified_at: Date | null;
  avatar_data_url: string | null;
  is_deleted: boolean;
}

export async function findPerson(
  database: Executor,
  userId: string,
): Promise<PersonRow | undefined> {
  return await database
    .selectFrom("users")
    .select([
      "id",
      "username",
      "display_name",
      "email",
      "email_verified_at",
      "avatar_data_url",
      "is_deleted",
    ])
    .where("id", "=", userId)
    .executeTakeFirst();
}

export async function emailInUse(
  database: Executor,
  email: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("users")
    .select("id")
    .where(sql<SqlBool>`lower(email) = lower(${email})`)
    .executeTakeFirst();
  return Boolean(row);
}

/** Live platform team roles (student left out) of one account. */
export async function listTeamRoles(
  database: Executor,
  userId: string,
): Promise<{ id: string; name: string; is_system: boolean }[]> {
  return await database
    .selectFrom("role_assignments as ra")
    .innerJoin("roles as r", "r.id", "ra.role_id")
    .select(["r.id", "r.name", "r.is_system"])
    .distinct()
    .where("ra.user_id", "=", userId)
    .where("ra.scope_type", "=", "platform")
    .where("r.name", "<>", "student")
    .where(sql<SqlBool>`(ra.expires_at is null or ra.expires_at > now())`)
    .orderBy("r.name")
    .execute();
}

/** Whether an account holds a team role beyond "TA" (two-step sign-in). */
export function holdsRoleBeyondTa(roles: readonly { id: string }[]): boolean {
  return roles.some((role) => role.id !== TA_ROLE_ID);
}

// --- Audit ---

export interface StaffAuditInsert {
  subjectUserId: string;
  actorUserId: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  details?: Record<string, Json>;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export async function insertAuditEvent(
  database: Executor,
  event: StaffAuditInsert,
): Promise<void> {
  await database
    .insertInto("staff_audit_events")
    .values({
      subject_user_id: event.subjectUserId,
      actor_user_id: event.actorUserId,
      action: event.action.slice(0, 64),
      target_type: event.targetType?.slice(0, 32) ?? null,
      target_id: event.targetId?.slice(0, 64) ?? null,
      details: (event.details ?? {}) as Json,
      ip_address: event.ipAddress?.slice(0, 64) ?? null,
      user_agent: event.userAgent?.slice(0, 400) ?? null,
    })
    .execute();
}

export interface AuditRow {
  id: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Json;
  ip_address: string | null;
  user_agent: string | null;
  created_at: Date;
  actor_id: string | null;
  actor_username: string | null;
  actor_display_name: string | null;
  actor_email: string | null;
  actor_avatar_data_url: string | null;
}

export async function listAuditEvents(
  database: Executor,
  subjectUserId: string,
  options: { before?: Date; limit: number },
): Promise<AuditRow[]> {
  let query = database
    .selectFrom("staff_audit_events as e")
    .leftJoin("users as a", "a.id", "e.actor_user_id")
    .select([
      "e.id",
      "e.action",
      "e.target_type",
      "e.target_id",
      "e.details",
      "e.ip_address",
      "e.user_agent",
      "e.created_at",
      "a.id as actor_id",
      "a.username as actor_username",
      "a.display_name as actor_display_name",
      "a.email as actor_email",
      "a.avatar_data_url as actor_avatar_data_url",
    ])
    .where("e.subject_user_id", "=", subjectUserId);
  if (options.before) query = query.where("e.created_at", "<", options.before);
  return await query
    .orderBy("e.created_at", "desc")
    .orderBy("e.id", "desc")
    .limit(options.limit)
    .execute();
}

/** Audit kept a year (TA_ROLE_PLAN.md §10). */
export async function purgeOldAuditEvents(
  database: Executor,
  before: Date,
): Promise<void> {
  await database
    .deleteFrom("staff_audit_events")
    .where("created_at", "<", before)
    .execute();
}

/** The chat message holding the TA's newest sign-in code, if any. */
export async function findLastCodeMessage(
  database: Executor,
  userId: string,
): Promise<{ roomId: string; seq: number } | null> {
  const row = await database
    .selectFrom("ta_accounts")
    .select(["last_code_room_id", "last_code_seq"])
    .where("user_id", "=", userId)
    .executeTakeFirst();
  if (!row?.last_code_room_id || row.last_code_seq === null) return null;
  return { roomId: row.last_code_room_id, seq: Number(row.last_code_seq) };
}

export async function setLastCodeMessage(
  database: Executor,
  userId: string,
  message: { roomId: string; seq: number } | null,
): Promise<void> {
  await database
    .updateTable("ta_accounts")
    .set({
      last_code_room_id: message?.roomId ?? null,
      last_code_seq: message?.seq ?? null,
    })
    .where("user_id", "=", userId)
    .execute();
}

/**
 * A removed TA account is closed for good: it can no longer sign in, and
 * its address is freed for a new TA account. Its posts stay.
 */
export async function closeAccount(
  database: Executor,
  userId: string,
): Promise<void> {
  await database
    .updateTable("users")
    .set({ is_deleted: true, email: null, updated_at: new Date() })
    .where("id", "=", userId)
    .execute();
}

/**
 * An admin's open request to sign in as a TA account ("Sign in as this
 * TA"): the newest one after `since` that no sign-in has used yet. While
 * it is open, the account's codes go to that admin's chats.
 */
export async function findAdminSignInClaim(
  database: Executor,
  taUserId: string,
  since: Date,
): Promise<{ adminUserId: string; createdAt: Date } | null> {
  const row = await database
    .selectFrom("staff_audit_events as e")
    .select(["e.actor_user_id", "e.created_at"])
    .where("e.subject_user_id", "=", taUserId)
    .where("e.action", "=", "sign_in.admin_requested")
    .where("e.actor_user_id", "is not", null)
    .where("e.created_at", ">", since)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom("staff_audit_events as s")
            .select(sql`1`.as("one"))
            .whereRef("s.subject_user_id", "=", "e.subject_user_id")
            .where("s.action", "=", "sign_in.succeeded")
            .whereRef("s.created_at", ">", "e.created_at"),
        ),
      ),
    )
    .orderBy("e.created_at", "desc")
    .limit(1)
    .executeTakeFirst();
  if (!row?.actor_user_id) return null;
  return { adminUserId: row.actor_user_id, createdAt: row.created_at };
}
