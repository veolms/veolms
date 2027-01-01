import type { SupportTicketCategory } from "@veolms/contracts";
import { VEO_AGENT_USER_ID, type DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

const VERSION_UP = sql<number>`version + 1`;

/**
 * The team changed a ticket: when the agent made it, what differs from the
 * agent's own choice is kept, for an admin to look at. Several changes are
 * one correction while it waits, and none when they end where they began.
 * An owner counts only when the agent chose them. Called in the
 * transaction of the change, with the ticket locked.
 */
export async function noteCorrection(
  trx: DatabaseExecutor,
  ticket: {
    id: string;
    category: SupportTicketCategory;
    assignee_id: string | null;
    assigned_by: string | null;
    veo_proposal_id: string | null;
  },
  change: {
    category: SupportTicketCategory;
    assigneeId: string | null;
    by: string;
    at: Date;
    /** Taking a change back is no correction of its own. */
    undo: boolean;
  },
) {
  if (!ticket.veo_proposal_id) return;
  // What was approved for another category teaches the wrong one now.
  if (change.category !== ticket.category) {
    await trx
      .updateTable("veo_agent_corrections")
      .set({ status: "superseded", version: VERSION_UP })
      .where("ticket_id", "=", ticket.id)
      .where("status", "=", "approved")
      .where("new_category", "!=", change.category)
      .execute();
  }
  const waiting = await trx
    .selectFrom("veo_agent_corrections")
    .selectAll()
    .where("ticket_id", "=", ticket.id)
    .where("status", "=", "pending")
    .forUpdate()
    .executeTakeFirst();
  const oldCategory = waiting?.old_category ?? ticket.category;
  const oldOwner = waiting
    ? waiting.old_owner_id
    : ticket.assigned_by === VEO_AGENT_USER_ID
      ? ticket.assignee_id
      : ticket.assignee_id === null && change.assigneeId !== null
        ? await agentsOwner(trx, ticket.id)
        : null;
  // With nobody in their place, the owner was not corrected.
  const newOwner = oldOwner && (change.assigneeId ?? oldOwner);
  const differs = oldCategory !== change.category || oldOwner !== newOwner;
  const values = {
    changed_by: change.by,
    changed_at: change.at,
    new_category: change.category,
    new_owner_id: newOwner,
  };
  if (waiting) {
    await trx
      .updateTable("veo_agent_corrections")
      .set({
        ...(differs ? values : { status: "superseded" as const }),
        version: VERSION_UP,
      })
      .where("id", "=", waiting.id)
      .execute();
  } else if (differs && !change.undo) {
    await trx
      .insertInto("veo_agent_corrections")
      .values({
        ticket_id: ticket.id,
        old_category: oldCategory,
        old_owner_id: oldOwner,
        ...values,
      })
      .execute();
  }
}

/** Whom the agent chose, when nobody but it chose one so far. */
async function agentsOwner(database: DatabaseExecutor, ticketId: string) {
  const events = await database
    .selectFrom("support_events")
    .select(["actor_id", "data"])
    .where("ticket_id", "=", ticketId)
    .where("type", "=", "assigned")
    .orderBy("seq")
    .limit(2)
    .execute();
  const [first, ...others] = events;
  return first?.actor_id === VEO_AGENT_USER_ID && others.length === 0
    ? ((first.data as { assigneeId?: string } | null)?.assigneeId ?? null)
    : null;
}

/** The learner took the ticket back: there is nothing to learn from it. */
export async function dropCorrections(trx: DatabaseExecutor, ticketId: string) {
  await trx
    .updateTable("veo_agent_corrections")
    .set({ status: "superseded", version: VERSION_UP })
    .where("ticket_id", "=", ticketId)
    .where("status", "in", ["pending", "approved"])
    .execute();
}

const corrections = (database: DatabaseExecutor) =>
  database
    .selectFrom("veo_agent_corrections as correction")
    .innerJoin("support_tickets as ticket", "ticket.id", "correction.ticket_id")
    .leftJoin("users as learner", "learner.id", "ticket.user_id")
    .leftJoin("users as changer", "changer.id", "correction.changed_by")
    .leftJoin("users as before", "before.id", "correction.old_owner_id")
    .leftJoin("users as after", "after.id", "correction.new_owner_id")
    .selectAll("correction")
    .select([
      "ticket.number",
      "ticket.title",
      "ticket.kind",
      "learner.display_name as learner_name",
      "learner.username as learner_username",
      "changer.username as changer_username",
      "before.username as old_owner_username",
      "after.username as new_owner_username",
      "changer.display_name as changer_name",
      "before.display_name as old_owner_name",
      "after.display_name as new_owner_name",
    ]);

export type CorrectionRow = Awaited<ReturnType<typeof list>>[number];

export async function list(
  database: DatabaseExecutor,
  status: "pending" | "approved",
  limit: number,
) {
  return await corrections(database)
    .where("correction.status", "=", status)
    .orderBy("correction.changed_at", "desc")
    .orderBy("correction.id")
    .limit(limit)
    .execute();
}

export async function countWaiting(database: DatabaseExecutor) {
  const row = await database
    .selectFrom("veo_agent_corrections")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("status", "=", "pending")
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

export async function find(database: DatabaseExecutor, id: string) {
  return await corrections(database)
    .where("correction.id", "=", id)
    .executeTakeFirst();
}

/**
 * Holds the correction's ticket, as every change of a ticket does first, so
 * its category stays what it is until the example is saved.
 */
export async function holdTicket(database: DatabaseExecutor, id: string) {
  return await database
    .selectFrom("support_tickets as ticket")
    .select("ticket.category")
    .where("ticket.id", "=", (eb) =>
      eb
        .selectFrom("veo_agent_corrections")
        .select("ticket_id")
        .where("id", "=", id),
    )
    .forUpdate()
    .executeTakeFirst();
}

export async function countApproved(database: DatabaseExecutor) {
  // One approval at a time counts them.
  await sql`
    select pg_advisory_xact_lock(hashtextextended('veo_agent_examples', 0))
  `.execute(database);
  const row = await database
    .selectFrom("veo_agent_corrections")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("status", "=", "approved")
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

/** False: it changed since `version` was read, or was dealt with. */
export async function review(
  database: DatabaseExecutor,
  id: string,
  version: number,
  from: "pending" | "approved",
  to: "approved" | "rejected" | "withdrawn",
  by: { userId: string; example?: string },
) {
  const saved = await database
    .updateTable("veo_agent_corrections")
    .set({
      status: to,
      reviewed_by: by.userId,
      reviewed_at: new Date(),
      version: VERSION_UP,
      ...(by.example === undefined ? {} : { example_text: by.example }),
    })
    .where("id", "=", id)
    .where("version", "=", version)
    .where("status", "=", from)
    .returning("ticket_id")
    .executeTakeFirst();
  if (saved && to === "approved") {
    // One example a ticket: the newest.
    await database
      .updateTable("veo_agent_corrections")
      .set({ status: "superseded", version: VERSION_UP })
      .where("ticket_id", "=", saved.ticket_id)
      .where("status", "=", "approved")
      .where("id", "!=", id)
      .execute();
  }
  return Boolean(saved);
}

/** Approved examples that are like these words, the most like them first. */
export async function findExamples(
  database: DatabaseExecutor,
  words: string,
  options: { alike: number; limit: number },
) {
  const alike = sql<number>`word_similarity(lower(correction.example_text), lower(${words}))`;
  return await database
    .selectFrom("veo_agent_corrections as correction")
    .innerJoin("support_tickets as ticket", "ticket.id", "correction.ticket_id")
    .select([
      sql<string>`correction.example_text`.as("text"),
      "correction.new_category as category",
      "ticket.kind",
    ])
    .where("correction.status", "=", "approved")
    .whereRef("ticket.category", "=", "correction.new_category")
    .where(alike, ">=", options.alike)
    .orderBy(alike, "desc")
    .orderBy("correction.reviewed_at", "desc")
    .orderBy("correction.id")
    .limit(options.limit)
    .execute();
}
