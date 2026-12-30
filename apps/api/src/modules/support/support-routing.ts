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
  /** The people set to take this category (may be empty), and who is away. */
  async routePeople(database: DatabaseExecutor, category: string) {
    return await database
      .selectFrom("support_routes as route")
      .leftJoin("support_away as away", "away.user_id", "route.user_id")
      .select(({ eb }) => [
        "route.user_id as id",
        "route.backup",
        eb("away.user_id", "is not", null).as("away"),
      ])
      .where("route.category", "=", category)
      .execute();
  },

  async listRoutes(database: DatabaseExecutor) {
    return await database
      .selectFrom("support_routes")
      .select(["category", "user_id", "backup"])
      .orderBy("category")
      .execute();
  },

  async listAway(database: DatabaseExecutor) {
    const rows = await database
      .selectFrom("support_away")
      .select("user_id")
      .orderBy("user_id")
      .execute();
    return rows.map((row) => row.user_id);
  },

  async setAway(
    database: DatabaseExecutor,
    userId: string,
    away: boolean,
    by: string,
  ) {
    if (away) {
      await database
        .insertInto("support_away")
        .values({ user_id: userId, set_by: by })
        .onConflict((conflict) => conflict.column("user_id").doNothing())
        .execute();
    } else {
      await database
        .deleteFrom("support_away")
        .where("user_id", "=", userId)
        .execute();
    }
  },

  /** `backupId` undefined: the backup stays, unless they are an owner now. */
  async replaceRoute(
    database: DatabaseExecutor,
    category: string,
    userIds: readonly string[],
    backupId: string | null | undefined,
  ) {
    // Two people saving the same category wait for each other.
    await sql`
      select pg_advisory_xact_lock(hashtextextended(${`support_route:${category}`}, 0))
    `.execute(database);
    const before = await database
      .deleteFrom("support_routes")
      .where("category", "=", category)
      .returning(["user_id", "backup"])
      .execute();
    const backup =
      backupId === undefined
        ? before.find((row) => row.backup)?.user_id
        : backupId;
    const rows = userIds.map((user_id) => ({
      category,
      user_id,
      backup: false,
    }));
    if (backup && !userIds.includes(backup)) {
      rows.push({ category, user_id: backup, backup: true });
    }
    if (rows.length === 0) return;
    await database.insertInto("support_routes").values(rows).execute();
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
 * Category-wise routing among the people set for the ticket's category who
 * still hold `support.manage` and are not away: its owners by
 * `chooseAssignee`, else its backup. Null when there is none: the ticket
 * stays unassigned rather than going to whoever happens to be on the team
 * (ticket #1079), and `nobodyThere` tells that people are set for it.
 */
export async function routeTicket(
  database: DatabaseExecutor,
  category: string,
): Promise<{ routed: RoutingChoice | null; nobodyThere: boolean }> {
  const [holders, people] = await Promise.all([
    listPlatformPermissionHolders(database, "support.manage", 200),
    supportRoutingRepository.routePeople(database, category),
  ]);
  const there = people.filter(({ id, away }) => !away && holders.includes(id));
  const owners = there.filter(({ backup }) => !backup);
  const rows = await supportRoutingRepository.workloads(
    database,
    (owners.length > 0 ? owners : there).map(({ id }) => id),
  );
  const chosen = chooseAssignee(
    rows.map((row) => ({
      id: row.id,
      openCount: Number(row.open_count),
      lastAssignedAt: row.last_assigned_at
        ? new Date(row.last_assigned_at)
        : null,
    })),
  );
  return {
    routed:
      chosen && owners.length === 0
        ? { id: chosen.id, reason: "backup, as the owner is away" }
        : chosen,
    nobodyThere: !chosen && people.length > 0,
  };
}

/** From this many learners on, the same problem is told of once. */
const MANY = 3;
const MANY_MINUTES = 10;

/**
 * How many people, this one included, reported nearly the same in a category
 * in the last minutes. From `MANY` on, `window` names the stretch of time its
 * one notification is for; every report is still a ticket of its own.
 */
export async function manyLikeIt(
  database: DatabaseExecutor,
  ticket: { id: string; userId: string; category: string; title: string },
  now: Date,
): Promise<{ people: number; window: number } | null> {
  const result = await sql<{ people: string }>`
    select count(distinct user_id) as people
    from support_tickets
    where kind = 'problem'
      and category = ${ticket.category}
      and user_id is distinct from ${ticket.userId}::uuid
      and id <> ${ticket.id}::uuid
      and created_at > now() - make_interval(mins => ${MANY_MINUTES}::int)
      and similarity(lower(title), lower(${ticket.title})) >= 0.4
  `.execute(database);
  const people = Number(result.rows[0]?.people ?? 0) + 1;
  return people < MANY
    ? null
    : { people, window: Math.floor(now.getTime() / (MANY_MINUTES * 60_000)) };
}
