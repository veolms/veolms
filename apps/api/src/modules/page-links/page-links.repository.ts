import type { DatabaseExecutor } from "@veolms/database";

export async function findPageLinkCode(
  database: DatabaseExecutor,
  path: string,
): Promise<string | undefined> {
  const row = await database
    .selectFrom("page_links")
    .select("code")
    .where("path", "=", path)
    .executeTakeFirst();
  return row?.code;
}

export async function findPageLinkPath(
  database: DatabaseExecutor,
  code: string,
): Promise<string | undefined> {
  const row = await database
    .selectFrom("page_links")
    .select("path")
    .where("code", "=", code)
    .executeTakeFirst();
  return row?.path;
}

/** False when the code or the path is already there: nothing is written. */
export async function insertPageLink(
  database: DatabaseExecutor,
  link: { code: string; path: string; created_by: string },
): Promise<boolean> {
  const row = await database
    .insertInto("page_links")
    .values(link)
    .onConflict((conflict) => conflict.doNothing())
    .returning("code")
    .executeTakeFirst();
  return row !== undefined;
}
