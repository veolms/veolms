import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";
import { STUDENT_ROLE, TA_ROLE } from "../../auth/index.ts";
import { newLearnerCode } from "./learner-codes.ts";

/**
 * This staff person's codes for these learners; a learner met for the first
 * time gets a new one. Calls at once for the same pair keep the first code
 * (on conflict do nothing, then read); a code already used by this person
 * for someone else is drawn again.
 */
export async function codesFor(
  database: DatabaseExecutor,
  staffId: string,
  learnerIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(learnerIds)];
  const codes = new Map<string, string>();
  if (ids.length === 0) return codes;
  const read = async (wanted: string[]) => {
    const rows = await database
      .selectFrom("learner_codes")
      .select(["learner_id", "code"])
      .where("staff_id", "=", staffId)
      .where("learner_id", "in", wanted)
      .execute();
    for (const row of rows) codes.set(row.learner_id, row.code);
  };
  await read(ids);
  // 32^6 codes: a draw that hits an earlier code is rare; three tries is plenty.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const missing = ids.filter((id) => !codes.has(id));
    if (missing.length === 0) break;
    await database
      .insertInto("learner_codes")
      .values(
        missing.map((learnerId) => ({
          staff_id: staffId,
          learner_id: learnerId,
          code: newLearnerCode(),
        })),
      )
      .onConflict((conflict) => conflict.doNothing())
      .execute();
    await read(missing);
  }
  return codes;
}

export interface Learner {
  id: string;
  username: string;
  name: string;
  email: string | null;
}

/** The learner behind this staff person's code; none for a closed account. */
export async function learnerOf(
  database: DatabaseExecutor,
  staffId: string,
  code: string,
): Promise<Learner | null> {
  const found = await database
    .selectFrom("learner_codes as known")
    .innerJoin("users as learner", "learner.id", "known.learner_id")
    .select([
      "learner.id",
      "learner.username",
      "learner.display_name as name",
      "learner.email",
    ])
    .where("known.staff_id", "=", staffId)
    .where("known.code", "=", code)
    .where("learner.is_deleted", "=", false)
    .executeTakeFirst();
  return found ?? null;
}

const INDIA = "91";
const digitsOf = (text: string) => text.replace(/\D/gu, "");

/** Whether it is the whole email, username or phone number, never a part. An
 * Indian number may come without its country code. */
export function isWhole(
  term: string,
  of: { email?: string | null; username: string; phoneNo?: string | null },
): boolean {
  const wanted = term.trim().toLowerCase();
  if (wanted === of.email?.toLowerCase()) return true;
  if (wanted.replace(/^@/u, "") === of.username.toLowerCase()) return true;
  if (!of.phoneNo || !/^\+?[\d\s().-]+$/u.test(wanted)) return false;
  const digits = digitsOf(wanted);
  const phone = digitsOf(of.phoneNo);
  return digits === phone || (digits.length === 10 && INDIA + digits === phone);
}

/** Usernames of the accounts this could be the whole email, username or phone
 * number of. Only a hint: what the person may see is checked by our route. */
export async function usernamesLike(
  database: DatabaseExecutor,
  term: string,
): Promise<string[]> {
  const wanted = term.trim().toLowerCase();
  const digits = digitsOf(wanted);
  const rows = await database
    .selectFrom("users")
    .select("username")
    .where("is_deleted", "=", false)
    .where((eb) =>
      eb.or([
        eb(eb.fn("lower", ["email"]), "=", wanted),
        eb(eb.fn("lower", ["username"]), "=", wanted.replace(/^@/u, "")),
        ...(digits.length >= 8
          ? [
              eb(sql<string>`regexp_replace(phone_no, '\\D', '', 'g')`, "in", [
                digits,
                INDIA + digits,
              ]),
            ]
          : []),
      ]),
    )
    .limit(5)
    .execute();
  return rows.map((row) => row.username);
}

/** The ids behind usernames, for lists of ours that carry no id. */
export async function idsOfUsernames(
  database: DatabaseExecutor,
  usernames: readonly string[],
): Promise<Map<string, string>> {
  if (usernames.length === 0) return new Map();
  const rows = await database
    .selectFrom("users")
    .select(["id", "username"])
    .where("username", "in", [...usernames])
    .execute();
  return new Map(rows.map((row) => [row.username, row.id]));
}

/** Which of these accounts are learners: no role but student or helper
 * account. Usernames in small letters. */
export async function learnersAmong(
  database: DatabaseExecutor,
  by: { usernames: readonly string[] } | { ids: readonly string[] },
): Promise<{ id: string; username: string }[]> {
  const wanted = "ids" in by ? by.ids : by.usernames;
  if (wanted.length === 0) return [];
  return await database
    .selectFrom("users")
    .select((eb) => ["id", eb.fn<string>("lower", ["username"]).as("username")])
    .where((eb) =>
      "ids" in by
        ? eb("id", "in", [...wanted])
        : eb(eb.fn("lower", ["username"]), "in", [...wanted]),
    )
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom("user_roles")
            .innerJoin("roles", "roles.id", "user_roles.role_id")
            .select("roles.id")
            .whereRef("user_roles.user_id", "=", "users.id")
            .where("roles.name", "not in", [STUDENT_ROLE, TA_ROLE]),
        ),
      ),
    )
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom("role_assignments")
            .innerJoin("roles", "roles.id", "role_assignments.role_id")
            .select("roles.id")
            .whereRef("role_assignments.user_id", "=", "users.id")
            .where("role_assignments.scope_type", "=", "platform")
            .where("roles.name", "not in", [STUDENT_ROLE, TA_ROLE])
            .where((eb) =>
              eb.or([
                eb("role_assignments.expires_at", "is", null),
                eb("role_assignments.expires_at", ">", new Date()),
              ]),
            ),
        ),
      ),
    )
    .execute();
}
