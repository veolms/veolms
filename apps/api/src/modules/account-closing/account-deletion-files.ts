import type { Database } from "@veolms/database";
import type { S3StorageService } from "@veolms/storage";
import type { Kysely } from "kysely";

const BATCH = 100;
const LEASE_MS = 5 * 60 * 1000;
/** An upload link handed out before the deletion can still be used a while. */
const SECOND_LOOK_MS = 24 * 60 * 60 * 1000;
const MAX_WAIT_MS = 6 * 60 * 60 * 1000;

/**
 * Removes the files of deleted accounts, saved with each deletion. A file is
 * removed at once and again a day later, for an upload that was under way.
 * What fails is tried again until it works. Any number of servers may run it:
 * a row is leased, and removing a file twice does nothing.
 */
export async function removeFilesOfDeletedAccounts(
  database: Kysely<Database>,
  storage: Pick<S3StorageService, "deleteObject" | "deletePrefix">,
  now = new Date(),
): Promise<{ removed: number; failed: number }> {
  const due = await database
    .updateTable("account_deletion_files")
    .set((eb) => ({
      attempt_count: eb("attempt_count", "+", 1),
      next_attempt_at: new Date(now.getTime() + LEASE_MS),
    }))
    .where("id", "in", (eb) =>
      eb
        .selectFrom("account_deletion_files")
        .select("id")
        .where("next_attempt_at", "<=", now)
        .orderBy("next_attempt_at")
        .limit(BATCH)
        .forUpdate()
        .skipLocked(),
    )
    .returningAll()
    .execute();

  let failed = 0;
  for (const file of due) {
    try {
      if (file.is_prefix) await storage.deletePrefix(file.storage_key);
      else await storage.deleteObject(file.storage_key);
      const secondLook = new Date(file.created_at.getTime() + SECOND_LOOK_MS);
      if (now >= secondLook) {
        await database
          .deleteFrom("account_deletion_files")
          .where("id", "=", file.id)
          .execute();
      } else {
        await database
          .updateTable("account_deletion_files")
          .set({
            next_attempt_at: secondLook,
            attempt_count: 0,
            last_error: null,
          })
          .where("id", "=", file.id)
          .execute();
      }
    } catch (error) {
      failed += 1;
      const wait = Math.min(60_000 * 2 ** file.attempt_count, MAX_WAIT_MS);
      await database
        .updateTable("account_deletion_files")
        .set({
          next_attempt_at: new Date(now.getTime() + wait),
          // The kind of failure only: a message can hold the file's address.
          last_error: error instanceof Error ? error.name : "Error",
        })
        .where("id", "=", file.id)
        .execute();
    }
  }
  return { removed: due.length - failed, failed };
}
