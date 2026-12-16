import {
  SYSTEM_NOTICES_USER_ID,
  type DatabaseExecutor as Executor,
} from "@veolms/database";

/** The notices sender's own user row: its name and picture. */
export async function findSenderProfile(database: Executor) {
  return await database
    .selectFrom("users")
    .select(["display_name", "avatar_data_url"])
    .where("id", "=", SYSTEM_NOTICES_USER_ID)
    .executeTakeFirst();
}

export async function setSenderProfile(
  database: Executor,
  changes: { display_name?: string; avatar_data_url?: string | null },
): Promise<void> {
  await database
    .updateTable("users")
    .set({ ...changes, updated_at: new Date() })
    .where("id", "=", SYSTEM_NOTICES_USER_ID)
    .execute();
}
