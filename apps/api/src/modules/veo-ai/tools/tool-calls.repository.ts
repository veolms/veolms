import type { Database, DatabaseExecutor } from "@veolms/database";
import { sql, type Kysely } from "kysely";
import type { VeoAiToolOutcome } from "@veolms/contracts";
import type { ToolCallCounts, ToolCallRow } from "./registry.ts";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * Writes a call's audit row and counts the person's earlier calls (limited
 * ones left out: a retrying app must not keep its own block alive), under a
 * per-person lock: calls sent at once queue here, so each sees the ones
 * before it and none slips past a limit.
 */
export async function claimCall(
  database: Kysely<Database>,
  row: ToolCallRow,
  now: Date,
): Promise<ToolCallCounts> {
  const minuteAgo = new Date(now.getTime() - MINUTE_MS);
  // Null matches nothing: a call from the app counts for no connection.
  const ofConnection = sql`connection_id = ${row.connection_id}::uuid`;
  // One still running counts, so calls sent at once cannot pass the limit.
  const ofTool = sql`tool = ${row.tool} and outcome <> 'refused'`;
  return await database.transaction().execute(async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext(${`veolms:veo-ai-tool-calls:${row.user_id}`}))`.execute(
      trx,
    );
    const counted = await trx
      .selectFrom("veo_ai_tool_calls")
      .select([
        sql<string>`count(*)`.as("day"),
        sql<string>`count(*) filter (where created_at > ${minuteAgo})`.as(
          "minute",
        ),
        sql<string>`count(*) filter (where created_at > ${minuteAgo} and kind <> 'read')`.as(
          "changes",
        ),
        sql<string>`count(*) filter (where ${ofConnection})`.as(
          "connection_day",
        ),
        sql<string>`count(*) filter (where ${ofConnection} and created_at > ${minuteAgo})`.as(
          "connection_minute",
        ),
        sql<string>`count(*) filter (where ${ofConnection} and created_at > ${minuteAgo} and kind <> 'read')`.as(
          "connection_changes",
        ),
        sql<string>`count(*) filter (where ${ofTool})`.as("tool_day"),
        sql<string>`count(*) filter (where ${ofTool} and course_id = ${row.course_id}::uuid)`.as(
          "tool_course_day",
        ),
      ])
      .where("user_id", "=", row.user_id)
      .where("created_at", ">", new Date(now.getTime() - DAY_MS))
      .where("outcome", "<>", "limited")
      .executeTakeFirstOrThrow();
    const inserted = await trx
      .insertInto("veo_ai_tool_calls")
      .values(row)
      .returning("id")
      .executeTakeFirstOrThrow();
    return {
      id: inserted.id,
      minute: Number(counted.minute),
      day: Number(counted.day),
      changes: Number(counted.changes),
      connectionMinute: Number(counted.connection_minute),
      connectionDay: Number(counted.connection_day),
      connectionChanges: Number(counted.connection_changes),
      toolDay: Number(counted.tool_day),
      toolCourseDay: Number(counted.tool_course_day),
    };
  });
}

/** Ends a claimed call: the row is frozen after this (append-only trigger). */
export async function finishCall(
  database: DatabaseExecutor,
  id: string,
  outcome: VeoAiToolOutcome,
  touched: string[],
): Promise<void> {
  await database
    .updateTable("veo_ai_tool_calls")
    .set({ outcome, touched_ids: touched, finished_at: new Date() })
    .where("id", "=", id)
    .execute();
}

/** One connection's newest calls, for its person's Connected apps page. */
export async function listConnectionCalls(
  database: DatabaseExecutor,
  userId: string,
  connectionId: string,
  limit: number,
) {
  return await database
    .selectFrom("veo_ai_tool_calls")
    .select(["door", "action", "kind", "outcome", "created_at"])
    .where("user_id", "=", userId)
    .where("connection_id", "=", connectionId)
    .orderBy("created_at", "desc")
    .limit(limit)
    .execute();
}
