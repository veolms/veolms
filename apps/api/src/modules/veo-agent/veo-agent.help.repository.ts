import type { VeoHelpAnswerText } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

const answers = (database: DatabaseExecutor) =>
  database
    .selectFrom("veo_help_answers as answer")
    .leftJoin("users as approver", "approver.id", "answer.approved_by")
    .selectAll("answer")
    .select("approver.display_name as approver_name");

export type HelpAnswerRow = Awaited<ReturnType<typeof list>>[number];

export async function list(database: DatabaseExecutor, limit: number) {
  return await answers(database)
    .orderBy("answer.created_at", "desc")
    .orderBy("answer.id")
    .limit(limit)
    .execute();
}

export async function insert(
  database: DatabaseExecutor,
  userId: string,
  drafts: readonly VeoHelpAnswerText[],
) {
  await database
    .insertInto("veo_help_answers")
    .values(
      drafts.map((draft) => ({
        draft: JSON.stringify(draft),
        created_by: userId,
      })),
    )
    .execute();
}

/** False: it changed since `version` was read, or is gone. */
export async function saveDraft(
  database: DatabaseExecutor,
  id: string,
  version: number,
  draft: VeoHelpAnswerText,
) {
  const saved = await database
    .updateTable("veo_help_answers")
    .set((eb) => ({
      draft: JSON.stringify(draft),
      version: eb("version", "+", 1),
      updated_at: new Date(),
    }))
    .where("id", "=", id)
    .where("version", "=", version)
    .executeTakeFirst();
  return saved.numUpdatedRows > 0n;
}

/** Sends the draft from now on, exactly as it was read; false as above. */
export async function approve(
  database: DatabaseExecutor,
  id: string,
  version: number,
  userId: string,
) {
  const saved = await database
    .updateTable("veo_help_answers")
    .set((eb) => ({
      live: sql<string>`draft`,
      version: eb("version", "+", 1),
      approved_by: userId,
      approved_at: new Date(),
      updated_at: new Date(),
    }))
    .where("id", "=", id)
    .where("version", "=", version)
    .executeTakeFirst();
  return saved.numUpdatedRows > 0n;
}

/** Not sent any more; the draft stays. */
export async function withdraw(database: DatabaseExecutor, id: string) {
  const saved = await database
    .updateTable("veo_help_answers")
    .set((eb) => ({
      live: null,
      version: eb("version", "+", 1),
      approved_by: null,
      approved_at: null,
      updated_at: new Date(),
    }))
    .where("id", "=", id)
    .executeTakeFirst();
  return saved.numUpdatedRows > 0n;
}

export async function remove(database: DatabaseExecutor, id: string) {
  await database.deleteFrom("veo_help_answers").where("id", "=", id).execute();
}

/** The answer is approved with this text; it stays so until `trx` ends. */
export async function isStillApproved(
  trx: DatabaseExecutor,
  id: string,
  body: string,
) {
  const row = await trx
    .selectFrom("veo_help_answers")
    .select("live")
    .where("id", "=", id)
    .forShare()
    .executeTakeFirst();
  const live = row?.live as VeoHelpAnswerText | null | undefined;
  return Boolean(live && [live.en, live.hi, live.hinglish].includes(body));
}

/** Approved answers, those most like the words first. */
export async function findLive(
  database: DatabaseExecutor,
  words: string,
  limit: number,
): Promise<Array<{ id: string; live: VeoHelpAnswerText }>> {
  const rows = await database
    .selectFrom("veo_help_answers")
    .select(["id", "live"])
    .where("live", "is not", null)
    .orderBy(
      sql`word_similarity(lower(live ->> 'question'), lower(${words}))`,
      "desc",
    )
    .orderBy("id")
    .limit(limit)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    live: row.live as VeoHelpAnswerText,
  }));
}
