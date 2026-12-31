import type { VeoOverviewResponse } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

import { countRecent } from "./veo-agent.jobs.repository.ts";

const DAY_MINUTES = 24 * 60;

/** How the agent did in the last days, for the admin's page. */
export async function readVeoOverview(
  database: DatabaseExecutor,
  days: number,
): Promise<VeoOverviewResponse> {
  const since = sql<Date>`now() - ${days} * interval '1 day'`;
  const count = sql<string>`count(*)`.as("count");
  const [tickets, unanswered, corrections, cost, messages] = await Promise.all([
    database
      .selectFrom("support_tickets")
      .select(count)
      .where("veo_proposal_id", "is not", null)
      .where("created_at", ">=", since)
      .executeTakeFirstOrThrow(),
    // A message is one question, however often it was read.
    database
      .selectFrom("veo_agent_audit")
      .select(sql<string>`count(distinct (room_id, source_seq))`.as("count"))
      .where("action", "=", "unanswered")
      .where("at", ">=", since)
      .executeTakeFirstOrThrow(),
    // Taken back before anyone looked at it: nothing was corrected.
    database
      .selectFrom("veo_agent_corrections")
      .select(count)
      .where((eb) =>
        eb.or([
          eb("status", "!=", "superseded"),
          eb("reviewed_at", "is not", null),
        ]),
      )
      .where("changed_at", ">=", since)
      .executeTakeFirstOrThrow(),
    database
      .selectFrom("ai_usage")
      .select([
        sql<string>`coalesce(sum(cost_usd), 0)`.as("all"),
        sql<string>`coalesce(sum(cost_usd) filter (where feature = 'agent.trial'), 0)`.as(
          "trial",
        ),
      ])
      .where("feature", "in", [
        "agent.decide",
        "agent.write",
        "agent.draft",
        "agent.trial",
      ])
      .where("created_at", ">=", since)
      .executeTakeFirstOrThrow(),
    countRecent(database, days * DAY_MINUTES),
  ]);
  return {
    days,
    tickets: Number(tickets.count),
    unanswered: Number(unanswered.count),
    corrections: Number(corrections.count),
    failed: messages.failed,
    costUsd: Number(cost.all),
    trialCostUsd: Number(cost.trial),
  };
}
