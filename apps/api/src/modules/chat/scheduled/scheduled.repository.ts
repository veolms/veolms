import type {
  ChatScheduledMessageTable,
  DatabaseExecutor as Executor,
} from "@veolms/database";
import { sql, type Insertable, type Selectable, type Updateable } from "kysely";

export type ScheduledRow = Selectable<ChatScheduledMessageTable>;

/** Messages whose time has come, that no server is sending. */
export const SCHEDULED_DUE = sql<boolean>`(
  deleted_at is null
  and failed_code is null
  and next_try_at <= now()
  and (held_until is null or held_until <= now())
  and (claimed_until is null or claimed_until <= now())
)`;

/**
 * Deleted ones that still hold words or files, and those kept long enough.
 * In between only the ids stay: a device that was closed since then may ask
 * for the same message once more, and must not bring it back.
 */
export const SCHEDULED_TO_CLEAN = sql<boolean>`(
  deleted_at is not null and (
    body <> '' or cardinality(attachment_ids) > 0
    or deleted_at < now() - interval '30 days'
  )
)`;

/**
 * The messages that wait to be sent later. Every read and change by a person
 * names the sender: nobody else's rows can be reached from here.
 */
export function createScheduledRepository() {
  return {
    /**
     * One at a time per person: two requests at once must not both take the
     * last place. Held until the transaction ends.
     */
    async lockSender(trx: Executor, senderId: string) {
      await sql`select pg_advisory_xact_lock(hashtext(${`veolms:chat-scheduled:${senderId}`}))`.execute(
        trx,
      );
    },

    async countWaiting(db: Executor, senderId: string): Promise<number> {
      const row = await db
        .selectFrom("chat_scheduled_messages")
        .select(sql<number>`count(*)::int`.as("n"))
        .where("sender_id", "=", senderId)
        .where("deleted_at", "is", null)
        .executeTakeFirstOrThrow();
      return row.n;
    },

    async list(db: Executor, senderId: string): Promise<ScheduledRow[]> {
      return db
        .selectFrom("chat_scheduled_messages")
        .selectAll()
        .where("sender_id", "=", senderId)
        .where("deleted_at", "is", null)
        .orderBy("send_at")
        .orderBy("created_at")
        .execute();
    },

    async findByClient(db: Executor, senderId: string, clientId: string) {
      return db
        .selectFrom("chat_scheduled_messages")
        .selectAll()
        .where("sender_id", "=", senderId)
        .where("client_id", "=", clientId)
        .executeTakeFirst();
    },

    /** The person's own message, held against the job and other changes. */
    async lockOwn(trx: Executor, senderId: string, id: string) {
      return trx
        .selectFrom("chat_scheduled_messages")
        .selectAll()
        .where("id", "=", id)
        .where("sender_id", "=", senderId)
        .forUpdate()
        .executeTakeFirst();
    },

    async insert(trx: Executor, row: Insertable<ChatScheduledMessageTable>) {
      return trx
        .insertInto("chat_scheduled_messages")
        .values(row)
        .returningAll()
        .executeTakeFirstOrThrow();
    },

    async update(
      trx: Executor,
      id: string,
      patch: Updateable<ChatScheduledMessageTable>,
    ) {
      return trx
        .updateTable("chat_scheduled_messages")
        .set({ ...patch, updated_at: new Date() })
        .where("id", "=", id)
        .returningAll()
        .executeTakeFirstOrThrow();
    },

    /**
     * Files held by a waiting message, or let go again. Answers how many
     * changed: fewer than asked means one is gone or not the sender's.
     */
    async moveFiles(
      trx: Executor,
      row: { senderId: string; roomId: string; ids: readonly string[] },
      from: "ready" | "waiting",
      to: "ready" | "waiting",
    ): Promise<number> {
      if (row.ids.length === 0) return 0;
      const result = await trx
        .updateTable("chat_uploads")
        .set({ status: to })
        .where("id", "in", row.ids)
        .where("owner_id", "=", row.senderId)
        .where("room_id", "=", row.roomId)
        .where("status", "=", from)
        .where("removed_at", "is", null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows);
    },

    async listFiles(db: Executor, senderId: string, ids: readonly string[]) {
      if (ids.length === 0) return [];
      return db
        .selectFrom("chat_uploads")
        .selectAll()
        .where("id", "in", ids)
        .where("owner_id", "=", senderId)
        .where("status", "=", "waiting")
        .where("removed_at", "is", null)
        .execute();
    },

    /**
     * Takes due messages for this server. Rows another server is taking are
     * skipped; a claim runs out, so a server that dies loses its messages to
     * the next one that looks.
     */
    async claimDue(
      db: Executor,
      token: string,
      limit: number,
      claimSeconds: number,
    ): Promise<ScheduledRow[]> {
      const result = await sql<ScheduledRow>`
        update chat_scheduled_messages
        set claim_token = ${token}::uuid,
          claimed_until = now() + make_interval(secs => ${claimSeconds})
        where id in (
          select id from chat_scheduled_messages
          where ${SCHEDULED_DUE}
          order by send_at, created_at
          limit ${limit}
          for update skip locked
        )
        returning *
      `.execute(db);
      return result.rows.sort(
        (a, b) =>
          a.send_at.getTime() - b.send_at.getTime() ||
          a.created_at.getTime() - b.created_at.getTime(),
      );
    },

    /** Still ours: the claim is renewed right before the message is sent. */
    async renewClaim(
      db: Executor,
      id: string,
      token: string,
      claimSeconds: number,
    ): Promise<boolean> {
      const result = await sql`
        update chat_scheduled_messages
        set claimed_until = now() + make_interval(secs => ${claimSeconds})
        where id = ${id}::uuid and claim_token = ${token}::uuid
      `.execute(db);
      return Number(result.numAffectedRows ?? 0) > 0;
    },

    /** Takes the message out of the waiting ones; false when no longer ours. */
    async removeClaimed(
      trx: Executor,
      id: string,
      token: string,
    ): Promise<boolean> {
      const result = await trx
        .deleteFrom("chat_scheduled_messages")
        .where("id", "=", id)
        .where("claim_token", "=", token)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },

    /**
     * Gives a message back after a try that did not send it; false when it is
     * no longer ours, or was sent after all.
     */
    async release(
      db: Executor,
      id: string,
      token: string,
      patch: Updateable<ChatScheduledMessageTable> = {},
    ): Promise<boolean> {
      const result = await db
        .updateTable("chat_scheduled_messages")
        .set({ ...patch, claim_token: null, claimed_until: null })
        .where("id", "=", id)
        .where("claim_token", "=", token)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },

    /**
     * Deleted a while ago (too late for Undo): their files are let go and
     * their words are gone; the row itself goes later (`SCHEDULED_TO_CLEAN`).
     */
    async purgeDeleted(db: Executor, before: Date) {
      await sql`
        with gone as (
          select id, sender_id, attachment_ids from chat_scheduled_messages
          where deleted_at < ${before} and ${SCHEDULED_TO_CLEAN}
          for update skip locked
        ), emptied as (
          update chat_scheduled_messages m
          set body = '', attachment_ids = '{}', mentions = '{}'
          from gone where m.id = gone.id
        )
        update chat_uploads u set status = 'ready'
        from gone
        where u.id = any (gone.attachment_ids)
          and u.owner_id = gone.sender_id
          and u.status = 'waiting'
      `.execute(db);
      await sql`
        delete from chat_scheduled_messages
        where deleted_at < now() - interval '30 days'
      `.execute(db);
    },
  };
}
