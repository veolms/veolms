import type {
  Database,
  DatabaseExecutor,
  VeoAgentJobTable,
} from "@veolms/database";
import { sql, type Kysely, type Selectable } from "kysely";

import type { ProposalRow } from "./veo-agent.cards.ts";
import { isStillApproved } from "./veo-agent.help.repository.ts";
import { assertNotTaken } from "./veo-agent.quiet.ts";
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
  /** Said before the cards, not after them. */
  first?: true;
  /** The help answer it is: said only while it is approved. */
  help?: string;
}

/** All that comes of one message, saved together. */
export interface Answer {
  /** The question these words answer, or leave behind. */
  closes: ProposalRow | null;
  /** A failed card this one replaces (Try again). */
  replaces: ProposalRow | null;
  /**
   * The cards its messages made before they were edited or deleted: a new
   * card takes the place of the old one, and one with none is dropped.
   */
  rewrites: ProposalRow[];
  cards: Array<{ card: repo.NewProposal; audit: repo.AuditEntry | null }>;
  replies: Reply[];
  /** Why the AI could not read it, however it was answered then. */
  failure: string | null;
  /** Notes what parts that are tried out would have done; nobody waits. */
  trials: Array<() => Promise<void>>;
}

export const newAnswer = (): Answer => ({
  closes: null,
  replaces: null,
  rewrites: [],
  cards: [],
  replies: [],
  failure: null,
  trials: [],
});

/** Quick messages wait this long for the next one... */
export const QUIET_MS = 1_200;
/** ...but no longer than this after the first of them. */
const QUIET_MOST_MS = 2_500;
/** Quick messages read together, at most. */
const TOGETHER_MOST = 5;

const inMs = (ms: number) =>
  sql<Date>`clock_timestamp() + ${ms} * interval '1 millisecond'`;

/**
 * A message is saved: so is the job to read it, or neither. False when the
 * chat is not the sender's own chat with the agent.
 */
export async function enqueue(
  database: DatabaseExecutor,
  message: {
    roomId: string;
    seq: number;
    senderId: string;
    quick: boolean;
    fromPage: string | null;
  },
): Promise<boolean> {
  const wait = message.quick ? QUIET_MS : 0;
  const added = await database
    .insertInto("veo_agent_jobs")
    .columns([
      "room_id",
      "user_id",
      "source_seq",
      "quick",
      "from_page",
      "available_at",
    ])
    .expression((eb) =>
      eb
        .selectFrom("veo_agent_conversations")
        .select([
          "room_id",
          "user_id",
          sql<string>`${message.seq}::bigint`.as("source_seq"),
          sql<boolean>`${message.quick}::boolean`.as("quick"),
          sql<string | null>`${message.fromPage}::text`.as("from_page"),
          inMs(wait).as("available_at"),
        ])
        .where("room_id", "=", message.roomId)
        .where("user_id", "=", message.senderId)
        // A team member answers there now.
        .where("taken_at", "is", null),
    )
    .onConflict((conflict) =>
      conflict.columns(["room_id", "source_seq"]).doNothing(),
    )
    .returning("id")
    .executeTakeFirst();
  if (added && message.quick) {
    // They are still writing: the ones before wait a little more too.
    await database
      .updateTable("veo_agent_jobs")
      .set({
        available_at: sql<Date>`least(
          created_at + ${QUIET_MOST_MS} * interval '1 millisecond',
          ${inMs(wait)}
        )`,
      })
      .where("room_id", "=", message.roomId)
      .where("status", "=", "queued")
      .where("quick", "=", true)
      .where("attempts", "=", 0)
      .where("changes", "=", 0)
      .execute();
  }
  return Boolean(added);
}

/**
 * A message was edited or deleted: the cards it is in, and what is being
 * read right now, are read again. False when there is nothing to do.
 */
export async function readAgain(
  database: DatabaseExecutor,
  message: { roomId: string; seq: number },
): Promise<boolean> {
  const seq = JSON.stringify([message.seq]);
  const result = await sql`
    update veo_agent_jobs j
    set changes = changes + 1,
        status = case when status = 'running' then status else 'queued' end,
        available_at = now(),
        attempts = case when status = 'running' then attempts else 0 end,
        answered_at = null,
        replies = case when status = 'running' then replies else '[]' end,
        finished_at = null,
        error_code = null
    where room_id = ${message.roomId}::uuid
      and (
        status = 'running'
        or (
          status in ('done', 'failed')
          and exists (
            select 1 from veo_agent_proposals p
            where p.job_id = j.id
              and p.state in ('pending', 'needs_input', 'failed')
              and (
                p.source_seq = ${message.seq}::bigint
                or p.draft -> 'wordSeqs' @> ${seq}::jsonb
                or p.draft -> 'extraSeqs' @> ${seq}::jsonb
              )
          )
        )
      )
  `.execute(database);
  return Number(result.numAffectedRows ?? 0) > 0;
}

/**
 * They said that the cards of this job are one request: it is read again as
 * one. False when one of them was used already, or there is only one.
 */
export async function keepTogether(
  database: Kysely<Database>,
  jobId: string,
): Promise<boolean> {
  return await database.transaction().execute(async (trx) => {
    const job = await trx
      .selectFrom("veo_agent_jobs")
      .select(["status", "keep_together"])
      .where("id", "=", jobId)
      .forUpdate()
      .executeTakeFirst();
    if (job?.status !== "done" || job.keep_together) return false;
    const cards = await trx
      .selectFrom("veo_agent_proposals")
      .select("state")
      .where("job_id", "=", jobId)
      .forUpdate()
      .execute();
    if (
      cards.length < 2 ||
      !cards.every(({ state }) =>
        ["pending", "needs_input", "failed"].includes(state),
      )
    ) {
      return false;
    }
    await trx
      .updateTable("veo_agent_jobs")
      .set((eb) => ({
        keep_together: true,
        changes: eb("changes", "+", 1),
        status: "queued",
        available_at: sql<Date>`clock_timestamp()`,
        attempts: 0,
        answered_at: null,
        replies: "[]",
        finished_at: null,
        error_code: null,
      }))
      .where("id", "=", jobId)
      .execute();
    return true;
  });
}

/** A message this card was made from has changed, and is not read yet. */
export async function isReadingAgain(
  database: DatabaseExecutor,
  jobId: string,
) {
  const row = await database
    .selectFrom("veo_agent_jobs")
    .select("id")
    .where("id", "=", jobId)
    .where("changes", ">", 0)
    .where("status", "in", ["queued", "running"])
    .where("answered_at", "is", null)
    .executeTakeFirst();
  return Boolean(row);
}

/** The cards of a job that nothing was made from yet. */
export async function openCardsOf(
  database: DatabaseExecutor,
  jobId: string,
): Promise<ProposalRow[]> {
  return await database
    .selectFrom("veo_agent_proposals")
    .selectAll()
    .where("job_id", "=", jobId)
    .where("state", "in", ["pending", "needs_input", "failed"])
    .orderBy("item")
    .execute();
}

/**
 * Takes the oldest message nobody reads yet (waiting, or left by a server
 * that stopped), but never before an earlier one of the same chat, and never
 * more than `limit` at once over all servers: each one read is a call to the
 * AI at a time. Nothing is read where a team member answers.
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
            select 1 from veo_agent_conversations c
            where c.room_id = j.room_id and c.taken_at is not null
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
    const job = result.rows[0];
    if (!job) return null;
    if (!job.quick || job.attempts > 1 || job.changes > 0) return job;
    // The quick messages right after it, with nothing in between, are read
    // with it. Kept on the job: whoever reads it again reads the same ones.
    const next = await trx
      .selectFrom("veo_agent_jobs")
      .select(["id", "source_seq"])
      .where("room_id", "=", job.room_id)
      .where("status", "=", "queued")
      .where("quick", "=", true)
      .where("attempts", "=", 0)
      .where("source_seq", ">", job.source_seq)
      .orderBy("source_seq")
      .limit(TOGETHER_MOST - 1)
      .forUpdate()
      .execute();
    const first = Number(job.source_seq);
    const more = next.filter(
      (one, index) => Number(one.source_seq) === first + index + 1,
    );
    if (more.length === 0) return job;
    await trx
      .updateTable("veo_agent_jobs")
      .set({ status: "done", finished_at: sql<Date>`clock_timestamp()` })
      .where(
        "id",
        "in",
        more.map((one) => one.id),
      )
      .execute();
    const withSeqs = more.map((one) => one.source_seq);
    await trx
      .updateTable("veo_agent_jobs")
      .set({ with_seqs: withSeqs })
      .where("id", "=", job.id)
      .execute();
    return { ...job, with_seqs: withSeqs };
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

/**
 * Lets go of the job: finished, or to be tried again after `retryInMs`. One
 * whose message changed while it was read is not finished: it goes back in
 * the line, and true is returned.
 */
export async function release(
  database: DatabaseExecutor,
  job: HeldJob,
  outcome:
    | { status: "done" }
    | { status: "failed"; errorCode: string }
    | { status: "queued"; errorCode: string; retryInMs: number },
): Promise<boolean> {
  if (outcome.status !== "queued") {
    // One statement decides: a change can come at any moment.
    const changed = sql<boolean>`changes > ${job.changes}`;
    const now = sql<Date>`clock_timestamp()`;
    const row = await database
      .updateTable("veo_agent_jobs")
      .set({
        status: sql`case when ${changed} then 'queued' else ${outcome.status} end`,
        attempts: sql`case when ${changed} then 0 else attempts end`,
        available_at: sql`case when ${changed} then ${now} else available_at end`,
        lease_token: null,
        lease_until: null,
        answered_at: sql`case when ${changed} then null else answered_at end`,
        replies: sql`case when ${changed} then '[]'::jsonb else replies end`,
        finished_at: sql`case when ${changed} then null else ${now} end`,
        ...(outcome.status === "failed"
          ? {
              error_code: sql`case when ${changed} then null else ${outcome.errorCode} end`,
            }
          : {}),
      })
      .where("id", "=", job.id)
      .where("lease_token", "=", job.lease_token)
      .returning("status")
      .executeTakeFirst();
    return row?.status === "queued";
  }
  await database
    .updateTable("veo_agent_jobs")
    .set({
      status: "queued",
      lease_token: null,
      lease_until: null,
      available_at: inMs(outcome.retryInMs),
      error_code: outcome.errorCode,
    })
    .where("id", "=", job.id)
    .where("lease_token", "=", job.lease_token)
    .execute();
  return false;
}

/** Something the answer was worked out from has changed since. */
class Changed extends Error {}
/** A message it was read from has: it is read again right after. */
class Stale extends Error {}

/**
 * Saves all that came of a message at once, with its job: after this it is
 * only written into the chat. "changed": the question it answers or the card
 * it replaces was used meanwhile, or a help answer was withdrawn, so nothing
 * is saved. "stale": the message itself was edited meanwhile, and nothing is
 * saved either. "lost": another server reads this message now.
 */
export async function saveAnswer(
  database: Kysely<Database>,
  answer: Answer,
  job: HeldJob | null,
): Promise<ProposalRow[] | "changed" | "stale" | "lost"> {
  try {
    return await database.transaction().execute(async (trx) => {
      // Before the job and the cards, as taking over does it.
      const roomId = (job ?? answer.replaces ?? answer.closes)?.room_id;
      if (roomId) await assertNotTaken(trx, roomId, { hold: true });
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
          .returning("changes")
          .executeTakeFirst();
        if (!held) return "lost";
        if (held.changes !== job.changes) throw new Stale();
      }
      for (const { help, body } of answer.replies) {
        if (help && !(await isStillApproved(trx, help, body))) {
          throw new Changed();
        }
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
      if (
        replaces &&
        !(await repo.deleteFailedProposal(trx, replaces.id, replaces.version))
      ) {
        throw new Changed();
      }
      const rows: ProposalRow[] = [];
      const old = new Map(answer.rewrites.map((row) => [row.item, row]));
      for (const { card, audit } of answer.cards) {
        const before = old.get(card.item);
        if (before) {
          old.delete(card.item);
          const row = await repo.updateProposal(
            trx,
            before.id,
            {
              kind: card.kind,
              state: card.state,
              draft: card.draft,
              question: card.question,
              failureCode: card.failureCode ?? null,
            },
            before.version,
          );
          if (!row) throw new Changed();
          rows.push(row);
          if (audit) {
            await repo.insertAudit(trx, { ...audit, proposalId: row.id });
          }
          continue;
        }
        const row =
          (await repo.insertProposal(trx, {
            ...card,
            jobId: job?.id ?? replaces?.job_id ?? null,
          })) ?? (await repo.reviveDropped(trx, card));
        if (!row) continue;
        rows.push(row);
        if (audit) {
          await repo.insertAudit(trx, { ...audit, proposalId: row.id });
        }
      }
      for (const row of old.values()) {
        const dropped = await repo.updateProposal(
          trx,
          row.id,
          { state: "cancelled", question: null, failureCode: repo.DROPPED },
          row.version,
        );
        if (!dropped) throw new Changed();
      }
      return rows;
    });
  } catch (error) {
    if (error instanceof Changed) return "changed";
    if (error instanceof Stale) return "stale";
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
