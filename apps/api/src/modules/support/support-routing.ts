import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

import { listPlatformPermissionHolders } from "../authorization/index.ts";

/** One support person as routing sees them. */
export interface RoutingCandidate {
  id: string;
  /** Tickets assigned to them that are not finished. */
  openCount: number;
  /** When they were last given a ticket (null: never). */
  lastAssignedAt: Date | null;
}

export interface RoutingChoice {
  id: string;
  /** One plain line for the ticket's Activity and the confirmation card. */
  reason: string;
}

/**
 * Who takes a new ticket: the person with the fewest open tickets; when
 * that ties, the one who was given a ticket longest ago (never first).
 * Pure, so the rule is easy to test and to explain.
 */
export function chooseAssignee(
  candidates: readonly RoutingCandidate[],
): RoutingChoice | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort(
    (a, b) =>
      a.openCount - b.openCount ||
      (a.lastAssignedAt?.getTime() ?? 0) - (b.lastAssignedAt?.getTime() ?? 0) ||
      a.id.localeCompare(b.id),
  );
  const first = sorted[0]!;
  const tied = sorted.filter((one) => one.openCount === first.openCount);
  return {
    id: first.id,
    reason:
      tied.length > 1
        ? `next in turn (${first.openCount} open ticket${first.openCount === 1 ? "" : "s"} each)`
        : `fewest open tickets (${first.openCount})`,
  };
}

export const supportRoutingRepository = {
  /** The people set to take this category (may be empty). */
  async routeUserIds(database: DatabaseExecutor, category: string) {
    const rows = await database
      .selectFrom("support_routes")
      .select("user_id")
      .where("category", "=", category)
      .execute();
    return rows.map((row) => row.user_id);
  },

  async listRoutes(database: DatabaseExecutor) {
    return await database
      .selectFrom("support_routes")
      .select(["category", "user_id"])
      .orderBy("category")
      .execute();
  },

  async replaceRoute(
    database: DatabaseExecutor,
    category: string,
    userIds: readonly string[],
  ) {
    await database
      .deleteFrom("support_routes")
      .where("category", "=", category)
      .execute();
    if (userIds.length === 0) return;
    await database
      .insertInto("support_routes")
      .values(userIds.map((user_id) => ({ category, user_id })))
      .execute();
  },

  async workloads(database: DatabaseExecutor, userIds: readonly string[]) {
    if (userIds.length === 0) return [];
    const result = await sql<{
      id: string;
      open_count: string;
      last_assigned_at: Date | null;
    }>`
      select
        u.id,
        (
          select count(*) from support_tickets t
          where t.assignee_id = u.id
            and ((t.kind = 'problem' and t.status <> 'resolved')
              or (t.kind = 'feedback' and t.status <> 'planned'))
        ) as open_count,
        (
          select max(t.assigned_at) from support_tickets t
          where t.assignee_id = u.id
        ) as last_assigned_at
      from users u
      where u.id in (${sql.join(userIds)}) and u.is_deleted = false
    `.execute(database);
    return result.rows;
  },
};

/**
 * Category-wise routing: the people set for the ticket's category (when any
 * is set and still holds `support.manage`), else everyone who does. Then
 * `chooseAssignee`. Null when nobody holds the permission.
 */
export async function routeTicket(
  database: DatabaseExecutor,
  category: string,
): Promise<RoutingChoice | null> {
  const holders = await listPlatformPermissionHolders(
    database,
    "support.manage",
    200,
  );
  const routed = (
    await supportRoutingRepository.routeUserIds(database, category)
  ).filter((id) => holders.includes(id));
  const pool = routed.length > 0 ? routed : holders;
  const rows = await supportRoutingRepository.workloads(database, pool);
  return chooseAssignee(
    rows.map((row) => ({
      id: row.id,
      openCount: Number(row.open_count),
      lastAssignedAt: row.last_assigned_at
        ? new Date(row.last_assigned_at)
        : null,
    })),
  );
}
