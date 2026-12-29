import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Updateable } from "kysely";

/** The academy's name and logo: the one academy row, if setup made it. */
export function findAcademyBrand(database: DatabaseExecutor) {
  return database
    .selectFrom("academy")
    .select(["id", "name", "logo_url", "legacy_brand"])
    .executeTakeFirst();
}

export async function updateAcademyBrand(
  database: DatabaseExecutor,
  id: string,
  changes: Pick<
    Updateable<Database["academy"]>,
    "name" | "logo_url" | "legacy_brand"
  >,
): Promise<void> {
  await database
    .updateTable("academy")
    .set({ ...changes, updated_at: new Date() })
    .where("id", "=", id)
    .execute();
}
