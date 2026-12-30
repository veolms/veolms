/** VeoAI tool calls in the flow tests. */
import { sql } from "kysely";
import type { FlowApp } from "./flow-app.ts";

/**
 * A break of five minutes: the person's earlier tool calls fall out of the
 * per-minute limits. The audit refuses every edit, so its guard is off for
 * this one statement, in the test database only.
 */
export async function takeABreak(flow: FlowApp, userId: string) {
  await flow.database.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    await sql`
      update veo_ai_tool_calls set created_at = created_at - interval '5 minutes'
      where user_id = ${userId}::uuid
    `.execute(trx);
  });
}
