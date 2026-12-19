import type { Kysely } from "kysely";

import type { Database } from "../schema.ts";
import {
  CLAUDE_ASSISTANT_USER_ID,
  SYSTEM_NOTICES_USER_ID,
  VEO_AGENT_USER_ID,
} from "../schema/index.ts";

/**
 * User rows the migrations themselves create. They can never sign in, and a
 * freshly migrated database already holds them, so they are not real data.
 */
const MIGRATION_USER_IDS = [
  CLAUDE_ASSISTANT_USER_ID,
  SYSTEM_NOTICES_USER_ID,
  VEO_AGENT_USER_ID,
];

/** The seed's own academy and administrator. */
export interface SeedOwnIds {
  academyId: string;
  adminId: string;
}

/**
 * Whether `pnpm db:seed` may write to this database. It may when the database
 * is freshly migrated, or when it holds only an earlier run of this seed. It
 * may not when the database holds another academy or real users, so that a
 * real academy is never mixed with demo data.
 */
export async function mayRunSeed(
  database: Kysely<Database>,
  { academyId, adminId }: SeedOwnIds,
): Promise<boolean> {
  const otherAcademy = await database
    .selectFrom("academy")
    .select("id")
    .where("id", "!=", academyId)
    .executeTakeFirst();
  if (otherAcademy) return false;
  const alreadySeeded = await database
    .selectFrom("academy")
    .select("id")
    .where("id", "=", academyId)
    .executeTakeFirst();
  if (alreadySeeded) return true;
  const otherUser = await database
    .selectFrom("users")
    .select("id")
    .where("id", "not in", [adminId, ...MIGRATION_USER_IDS])
    .executeTakeFirst();
  return !otherUser;
}
