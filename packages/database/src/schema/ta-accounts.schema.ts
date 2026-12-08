import type { ColumnType, Generated } from "kysely";

import type { Json } from "./json.schema.ts";

/**
 * The academy's own notices sender (the "ProCodrr" chat): a user row that
 * can never sign in (no email, no phone, no roles). It writes sign-in codes
 * for TA accounts into their main account's chats. Its name and picture are
 * the academy's brand unless an admin changes them (Chat settings).
 */
export const SYSTEM_NOTICES_USER_ID = "00000000-0000-4000-a000-000000000100";

export function isSystemNoticesUserId(
  userId: string | null | undefined,
): boolean {
  return userId === SYSTEM_NOTICES_USER_ID;
}

/** The built-in "TA" role every TA account holds by default. */
export const TA_ROLE_ID = "00000000-0000-4000-8000-00000000000b";
export const TA_ROLE_NAME = "TA";

export type TaAccountStatus = "active" | "suspended";

/**
 * A TA (teacher assistant) account: a staff sign-in (farhan@procodrr.com)
 * an admin made for a learner. Its codes go to the learner's own account
 * ("main") as a chat message, never by email. What it may do is its roles.
 */
export interface TaAccountTable {
  user_id: string;
  /** The learner account its sign-in codes go to; null once unlinked. */
  main_user_id: string | null;
  status: Generated<TaAccountStatus>;
  created_by: string | null;
  /** The chat message holding the newest sign-in code (to mark it later). */
  last_code_room_id: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
  last_code_seq: ColumnType<
    string | null,
    string | number | null | undefined,
    string | number | null
  >;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** What a TA account did, and what admins changed about it. */
export interface StaffAuditEventTable {
  id: Generated<string>;
  /** The account the event is about (the TA). */
  subject_user_id: string;
  /** Who did it: the TA, an admin, or null for the system. */
  actor_user_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: ColumnType<Json, Json | undefined, Json>;
  ip_address: string | null;
  user_agent: string | null;
  created_at: Generated<Date>;
}
