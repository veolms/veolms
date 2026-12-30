import type {
  Database,
  DatabaseExecutor,
  VeoAgentJobTable,
} from "@veolms/database";
import { sql, type Kysely, type Selectable } from "kysely";

import type { ProposalRow } from "./veo-agent.cards.ts";
import * as repo from "./veo-agent.repository.ts";

export type JobRow = Selectable<VeoAgentJobTable>;

/** A job as this server holds it. */
export type HeldJob = JobRow & { lease_token: string };

/** Something the agent says in the chat without a card. */
export interface Reply {
  /** The chat message's `clientId`: said once, however often it is sent. */
  id: string;
  replyTo: number;
  body: string;
}

/** All that comes of one message, saved together. */
export interface Answer {
  /** The question these words answer, or leave behind. */
  closes: ProposalRow | null;
  /** A failed card this one replaces (Try again). */
  replaces: ProposalRow | null;
  cards: Array<{ card: repo.NewProposal; audit: repo.AuditEntry | null }>;
  replies: Reply[];
  /** Why the AI could not read it, however it was answered then. */
  failure: string | null;
}

export const newAnswer = (): Answer => ({
  closes: null,
  replaces: null,
  cards: [],
  replies: [],
  failure: null,
});

/** A message is saved: so is the job to read it, or neither. */
export async function enqueue(
  database: DatabaseExecutor,
  message: { roomId: string; seq: number; senderId: string },
) {
  await database
    .insertInto("veo_agent_jobs")
    .columns(["room_id", "user_id", "source_seq"])
    .expression((eb) =>
      eb
        .selectFrom("veo_agent_conversations")
        .select([
          "room_id",
          "user_id",
          sql<string>`${message.seq}::bigint`.as("source_seq"),
        ])
        .where("room_id", "=", message.roomId)
        .where("user_id", "=", message.senderId),
    )
    .onConflict((conflict) =>
      conflict.columns(["room_id", "source_seq"]).doNothing(),
    )
    .execute();
}

/**
 * Takes the oldest message nobody reads yet (waiting, or left by a server
 * that stopped), but never before an earlier one of the same chat, and never
 * more than `limit` at once over all servers: each one read is a call to the
 * AI at a time.
 */
export async function claim(
  database: Kysely<Database>,
  limit: number,
  leaseMs: number,
): Promise<HeldJob | null> {
  return await database.transaction().execute(async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext('veo-agent-jobs'))`.execute(
      trx,
    );
    const result = await sql<HeldJob>`
      update veo_agent_jobs
      set status = 'running',
          attempts = attempts + 1,
          lease_token = gen_random_uuid(),
          lease_until = clock_timestamp() + ${leaseMs} * interval '1 millisecond'
      where id = (
        select j.id from veo_agent_jobs j
        where (
            (j.status = 'queued' and j.available_at <= clock_timestamp())
            or (j.status = 'running' and j.lease_until <= clock_timestamp())
          )
          and not exists (
            select 1 from veo_agent_jobs earlier
            where earlier.room_id = j.room_id
              and earlier.source_seq < j.source_seq
              and earlier.status in ('queued', 'running')
          )
          and (
            select count(*) from veo_agent_jobs held
            where held.status = 'running'
              and held.lease_until > clock_timestamp()
          ) < ${limit}
        order by j.created_at, j.source_seq
        limit 1
        for update skip locked
      )
      returning *
    `.execute(trx);
    return result.rows[0] ?? null;
  });
}

/** Holds the job longer; false when another server has it by now. */
export async function renew(
  database: DatabaseExecutor,
  job: HeldJob,
  leaseMs: number,
) {
  const row = await database
    .updateTable("veo_agent_jobs")
    .set({
      lease_until: sql<Date>`clock_timestamp() + ${leaseMs} * interval '1 millisecond'`,
    })
    .where("id", "=", job.id)
    .where("lease_token", "=", job.lease_token)
    .returning("id")
    .executeTakeFirst();
  return Boolean(row);
}

/** Lets go of the job: finished, or to be tried again after `retryInMs`. */
export async function release(
  database: DatabaseExecutor,
  job: HeldJob,
  outcome:
    | { status: "done" }
    | { status: "failed"; errorCode: string }
    | { status: "queued"; errorCode: string; retryInMs: number },
) {
  await database
    .updateTable("veo_agent_jobs")
    .set({
      status: outcome.status,
      lease_token: null,
      lease_until: null,
      ...(outcome.status === "queued"
        ? {
            available_at: sql<Date>`clock_timestamp() + ${outcome.retryInMs} * interval '1 millisecond'`,
          }
        : { finished_at: sql<Date>`clock_timestamp()` }),
      ...(outcome.status === "done" ? {} : { error_code: outcome.errorCode }),
    })
    .where("id", "=", job.id)
    .where("lease_token", "=", job.lease_token)
    .execute();
}

/** Something the answer was worked out from has changed since. */
class Changed extends Error {}

/**
 * Saves all that came of a message at once, with its job: after this it is
 * only written into the chat. "changed": the question it answers or the card
 * it replaces was used meanwhile, so nothing is saved. "lost": another
 * server reads this message now.
 */
export async function saveAnswer(
  database: Kysely<Database>,
  answer: Answer,
  job: HeldJob | null,
): Promise<ProposalRow[] | "changed" | "lost"> {
  try {
    return await database.transaction().execute(async (trx) => {
      if (job) {
        const held = await trx
          .updateTable("veo_agent_jobs")
          .set({
            answered_at: sql<Date>`clock_timestamp()`,
            replies: JSON.stringify(answer.replies),
            closed_proposal_id: answer.closes?.id ?? null,
            error_code: answer.failure,
          })
          .where("id", "=", job.id)
          .where("lease_token", "=", job.lease_token)
          .returning("id")
          .executeTakeFirst();
        if (!held) return "lost";
      }
      const { closes, replaces } = answer;
      if (
        closes &&
        !(await repo.updateProposal(
          trx,
          closes.id,
          { state: "cancelled", question: null },
          closes.version,
        ))
      ) {
        throw new Changed();
      }
      if (replaces && !(await repo.deleteFailedProposal(trx, replaces.id))) {
        throw new Changed();
      }
      const rows: ProposalRow[] = [];
      for (const { card, audit } of answer.cards) {
        const row = await repo.insertProposal(trx, {
          ...card,
          jobId: job?.id ?? replaces?.job_id ?? null,
        });
        if (!row) continue;
        rows.push(row);
        if (audit) await repo.insertAudit(trx, audit);
      }
      return rows;
    });
  } catch (error) {
    if (error instanceof Changed) return "changed";
    throw error;
  }
}

/**
 * Failures that are no fault: the person's own limit, or an AI that an
 * admin has switched off or not set up.
 */
const EXPECTED = ["AI_PERSON_LIMIT", "AI_DISABLED", "AI_NOT_CONFIGURED"];

/** Messages read since `minutes` ago, and those that could not be. */
export async function countRecent(database: DatabaseExecutor, minutes: number) {
  const row = await database
    .selectFrom("veo_agent_jobs")
    .select([
      sql<string>`count(*)`.as("total"),
      sql<string>`count(*) filter (
        where status = 'failed' or (
          error_code is not null
          and error_code not in (${sql.join(EXPECTED)})
        )
      )`.as("failed"),
    ])
    .where(
      "finished_at",
      ">",
      sql<Date>`clock_timestamp() - ${minutes} * interval '1 minute'`,
    )
    .executeTakeFirstOrThrow();
  return { total: Number(row.total), failed: Number(row.failed) };
}

/** Forgets finished jobs after a month; the cards and the trail stay. */
export async function deleteOld(database: Kysely<Database>, limit = 500) {
  await database
    .deleteFrom("veo_agent_jobs")
    .where("id", "in", (eb) =>
      eb
        .selectFrom("veo_agent_jobs")
        .select("id")
        .where("finished_at", "<", sql<Date>`now() - interval '30 days'`)
        .limit(limit),
    )
    .execute();
}

/** The saved answer of a job, to write into the chat. */
export async function readAnswer(database: DatabaseExecutor, jobId: string) {
  const job = await database
    .selectFrom("veo_agent_jobs")
    .select(["replies", "closed_proposal_id", "answered_at"])
    .where("id", "=", jobId)
    .executeTakeFirst();
  if (!job?.answered_at) return null;
  const cards = await database
    .selectFrom("veo_agent_proposals")
    .selectAll()
    .where("job_id", "=", jobId)
    .orderBy("item")
    .execute();
  const closed = job.closed_proposal_id
    ? await repo.findProposal(database, job.closed_proposal_id)
    : null;
  return { closed: closed ?? null, cards, replies: job.replies as Reply[] };
}
