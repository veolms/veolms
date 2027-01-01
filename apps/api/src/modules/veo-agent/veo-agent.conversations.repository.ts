import {
  VEO_AGENT_USER_ID,
  type Database,
  type DatabaseExecutor,
} from "@veolms/database";
import { sql, type Kysely, type RawBuilder } from "kysely";

import { containsPattern } from "../../lib/like-pattern.ts";

/** Search text shorter than this only looks at names. */
const WORDS_FROM = 3;

/** From here on the team may read: not what came before, or was cleared. */
const FROM = sql`greatest(c.staff_from_seq, coalesce(cm.cleared_seq, 0) + 1)`;

/** The messages whose words or files a card holds, beside its own. */
const CARD_SEQS = sql`jsonb_array_elements_text(
  coalesce(p.draft -> 'wordSeqs', '[]'::jsonb)
    || coalesce(p.draft -> 'extraSeqs', '[]'::jsonb)
    || coalesce(p.draft -> 'quotedSeq', '[]'::jsonb)
)`;

/** A card with words or files from before `from` in it. */
const holdsEarlier = (from: RawBuilder<unknown>) => sql`(
  p.source_seq < ${from}
  or exists (
    select 1 from ${CARD_SEQS} as word(seq) where word.seq::bigint < ${from}
  )
)`;

/**
 * A draft of words that were deleted or edited since. It is made again, but
 * not while a team member answers: until then nobody is shown the old words.
 */
const IS_OUTDATED = sql`(
  p.state in ('pending', 'needs_input', 'failed')
  and (
    exists (
      select 1 from veo_agent_jobs j
      where j.id = p.job_id and j.changes > 0
        and j.status in ('queued', 'running') and j.answered_at is null
    )
    or exists (
      select 1 from chat_messages gone
      where gone.room_id = p.room_id and gone.deleted_at is not null
        and (gone.seq = p.source_seq
          or gone.seq in (select word.seq::bigint from ${CARD_SEQS} as word(seq)))
    )
  )
)`;

/**
 * A message the team may read. An answer of the agent to an earlier message
 * may repeat its words, and so may a card: they are left out too.
 */
const READABLE = sql`
  m.room_id = c.room_id
  and m.seq >= ${FROM}
  and (m.sender_id is distinct from ${VEO_AGENT_USER_ID}::uuid
    or ((m.reply_to_seq is null or m.reply_to_seq >= ${FROM})
      and not exists (
        select 1 from veo_agent_proposals p
        where p.room_id = m.room_id and p.message_seq = m.seq
          and (${holdsEarlier(FROM)} or ${IS_OUTDATED})
      )))
`;

/** On the team: any role for the whole platform but a learner's. */
const IS_TEAM = sql`(
  exists (
    select 1 from user_roles ur join roles ro on ro.id = ur.role_id
    where ur.user_id = c.user_id and ro.name <> 'student'
  )
  or exists (
    select 1 from role_assignments ra join roles ro on ro.id = ra.role_id
    where ra.user_id = c.user_id and ra.scope_type = 'platform'
      and (ra.expires_at is null or ra.expires_at > now())
      and ro.name <> 'student'
  )
)`;

/**
 * Chats of learners who were told that the team may read here. Those of team
 * members stay theirs: they give the agent tasks and messages to send.
 */
const VISIBLE = sql`
  c.staff_from_seq is not null
  and not u.is_deleted
  and not ${IS_TEAM}
`;

export interface ConversationRow {
  room_id: string;
  user_id: string;
  name: string | null;
  avatar: string | null;
  from_seq: number | string;
  taken_by: string | null;
  taken_at: Date | null;
  taken_name: string | null;
  handoff: number;
  /** As text: a date in JavaScript loses its microseconds. */
  active_at: string;
  last_body: string;
  last_at: Date;
  last_sender: string | null;
  last_is_team: boolean;
}

const select = (where: RawBuilder<unknown>, rest: RawBuilder<unknown>) =>
  sql<ConversationRow>`
    select c.room_id, c.user_id, u.display_name as name,
      u.avatar_data_url as avatar, ${FROM} as from_seq,
      c.taken_by, c.taken_at, taker.display_name as taken_name, c.handoff,
      r.last_message_at::text as active_at,
      coalesce(left(last.body, 200), '') as last_body,
      coalesce(last.created_at, r.last_message_at, c.taken_at) as last_at,
      last.sender_id as last_sender,
      exists (
        select 1 from veo_agent_team_messages t
        where t.room_id = c.room_id and t.seq = last.seq
          and t.sender_id is not null
      ) as last_is_team
    from veo_agent_conversations c
    join chat_rooms r on r.id = c.room_id
    join users u on u.id = c.user_id
    left join users taker on taker.id = c.taken_by
    left join chat_members cm
      on cm.room_id = c.room_id and cm.user_id = c.user_id
    left join lateral (
      select m.seq, m.body, m.created_at, m.sender_id from chat_messages m
      where ${READABLE} and m.deleted_at is null
      order by m.seq desc limit 1
    ) last on true
    where ${VISIBLE} and ${where}
      -- Cleared by the learner: still there for whoever answers in it.
      and (last.seq is not null or c.taken_at is not null)
    ${rest}
  `;

export async function listConversations(
  database: DatabaseExecutor,
  filter: {
    viewerId: string;
    q: string;
    state: "all" | "taken" | "mine";
    after: { at: string; roomId: string } | null;
    limit: number;
  },
): Promise<ConversationRow[]> {
  const like = containsPattern(filter.q);
  const words =
    filter.q.length < WORDS_FROM
      ? sql`false`
      : sql`exists (
          select 1 from chat_messages m
          where ${READABLE} and m.deleted_at is null and m.body ilike ${like}
        )`;
  const conditions = [
    // Only the welcome: nobody to read yet.
    sql`(c.taken_at is not null or exists (
      select 1 from chat_messages m
      where ${READABLE} and m.sender_id = c.user_id
    ))`,
    filter.q ? sql`(u.display_name ilike ${like} or ${words})` : sql`true`,
    filter.state === "all"
      ? sql`true`
      : filter.state === "taken"
        ? sql`c.taken_at is not null`
        : sql`c.taken_at is not null and c.taken_by = ${filter.viewerId}::uuid`,
    filter.after
      ? sql`(r.last_message_at, c.room_id) <
          (${filter.after.at}::timestamptz, ${filter.after.roomId}::uuid)`
      : sql`true`,
  ];
  const { rows } = await select(
    sql.join(conditions, sql` and `),
    sql`order by r.last_message_at desc, c.room_id desc limit ${filter.limit}`,
  ).execute(database);
  return rows;
}

export async function findConversation(
  database: DatabaseExecutor,
  roomId: string,
): Promise<ConversationRow | undefined> {
  const { rows } = await select(
    sql`c.room_id = ${roomId}::uuid`,
    sql``,
  ).execute(database);
  return rows[0];
}

/** Who on the team wrote these messages, by their number. */
export async function teamWriters(
  database: DatabaseExecutor,
  roomId: string,
  seqs: readonly number[],
) {
  if (seqs.length === 0) return new Map<number, string | null>();
  const rows = await database
    .selectFrom("veo_agent_team_messages as t")
    .innerJoin("users as u", "u.id", "t.sender_id")
    .select(["t.seq", "u.display_name"])
    .where("t.room_id", "=", roomId)
    .where("t.seq", "in", seqs.map(String))
    .execute();
  return new Map(rows.map((row) => [Number(row.seq), row.display_name]));
}

/** Whether the trail says so already for the last hour. */
export async function hasReadLately(
  database: DatabaseExecutor,
  viewerId: string,
  roomId: string,
) {
  const row = await database
    .selectFrom("veo_agent_audit")
    .select("id")
    .where("user_id", "=", viewerId)
    .where("room_id", "=", roomId)
    .where("action", "=", "staff_read")
    .where("at", ">", sql<Date>`now() - interval '1 hour'`)
    .limit(1)
    .executeTakeFirst();
  return Boolean(row);
}

/**
 * Which of these messages show a card with words from before `fromSeq`, or
 * with words that are no longer there.
 */
export async function withHiddenWords(
  database: DatabaseExecutor,
  roomId: string,
  fromSeq: number,
  seqs: readonly number[],
): Promise<Set<number>> {
  if (seqs.length === 0) return new Set();
  const { rows } = await sql<{ seq: string }>`
    select p.message_seq as seq from veo_agent_proposals p
    where p.room_id = ${roomId}::uuid
      and p.message_seq in (${sql.join(seqs.map(String))})
      and (${holdsEarlier(sql`${fromSeq}::bigint`)} or ${IS_OUTDATED})
  `.execute(database);
  return new Set(rows.map((row) => Number(row.seq)));
}

/** Drafts and questions still open, from messages the team may read. */
export async function openCards(
  database: DatabaseExecutor,
  roomId: string,
  fromSeq: number,
) {
  return await database
    .selectFrom("veo_agent_proposals as p")
    .selectAll()
    .where("room_id", "=", roomId)
    .where(sql<boolean>`not ${holdsEarlier(sql`${fromSeq}::bigint`)}`)
    .where(sql<boolean>`not ${IS_OUTDATED}`)
    .where("message_seq", "is not", null)
    .where("state", "in", ["pending", "needs_input", "failed"])
    .orderBy("created_at")
    .orderBy("item")
    .limit(20)
    .execute();
}

/** The number of the message a file was sent in, unless it was removed. */
export async function fileSeq(
  database: DatabaseExecutor,
  roomId: string,
  uploadId: string,
) {
  const row = await database
    .selectFrom("chat_uploads")
    .select("message_seq")
    .where("id", "=", uploadId)
    .where("room_id", "=", roomId)
    .where("status", "=", "attached")
    .where("removed_at", "is", null)
    .executeTakeFirst();
  return row?.message_seq == null ? null : Number(row.message_seq);
}

/** The person was told that the team may read here: from now on it may. */
export async function noteNotice(
  database: Kysely<Database>,
  roomId: string,
  userId: string,
) {
  await database.transaction().execute(async (trx) => {
    // No message gets in while the first one the team may read is worked out.
    await lockRoom(trx, roomId);
    await sql`
      update veo_agent_conversations c
      set staff_from_seq =
        (select last_seq + 1 from chat_rooms where id = c.room_id)
      where c.room_id = ${roomId}::uuid
        and c.user_id = ${userId}::uuid
        and c.staff_from_seq is null
    `.execute(trx);
  });
}

/**
 * Someone on the team writes in their own chat: it is theirs alone, also if
 * they are a learner again one day, who is then told anew. In the
 * transaction that saves the message, which holds the chat.
 */
export async function keepTeamChatPrivate(
  database: DatabaseExecutor,
  roomId: string,
  userId: string,
) {
  await sql`
    update veo_agent_conversations c
    set staff_from_seq = null,
        taken_by = null, taken_at = null, last_staff_at = null
    where c.room_id = ${roomId}::uuid
      and c.user_id = ${userId}::uuid
      and c.staff_from_seq is not null
      and ${IS_TEAM}
  `.execute(database);
}

/** Always before the conversation's own row: a message being saved has it. */
async function lockRoom(database: DatabaseExecutor, roomId: string) {
  await database
    .selectFrom("chat_rooms")
    .select("id")
    .where("id", "=", roomId)
    .forUpdate()
    .execute();
}

async function lockConversation(database: DatabaseExecutor, roomId: string) {
  await lockRoom(database, roomId);
  return await database
    .selectFrom("veo_agent_conversations")
    .select(["taken_by", "taken_at", "handoff"])
    .where("room_id", "=", roomId)
    .forUpdate()
    .executeTakeFirst();
}

/**
 * Gives the chat to a team member. "taken": somebody else has it. What the
 * agent was reading or about to read is dropped; an edited message is still
 * read again after the chat is handed back.
 */
export async function takeOver(
  database: Kysely<Database>,
  roomId: string,
  userId: string,
): Promise<{ handoff: number; isNew: boolean } | "taken" | "gone"> {
  return await database.transaction().execute(async (trx) => {
    const row = await lockConversation(trx, roomId);
    if (!row) return "gone";
    if (row.taken_at) {
      return row.taken_by === userId
        ? { handoff: row.handoff, isNew: false }
        : "taken";
    }
    const handoff = row.handoff + 1;
    const now = sql<Date>`clock_timestamp()`;
    await trx
      .updateTable("veo_agent_conversations")
      .set({ taken_by: userId, taken_at: now, last_staff_at: now, handoff })
      .where("room_id", "=", roomId)
      .execute();
    await sql`
      update veo_agent_jobs
      set status = case when changes > 0 then 'queued' else 'done' end,
          finished_at = case when changes > 0 then null else ${now} end,
          attempts = 0, lease_token = null, lease_until = null
      where room_id = ${roomId}::uuid and status in ('queued', 'running')
    `.execute(trx);
    return { handoff, isNew: true };
  });
}

/**
 * The agent answers again. "other": a colleague has the chat, and `anyone` is
 * not set. Questions it had asked are closed, and drafts nobody saw dropped.
 */
export async function handBack(
  database: Kysely<Database>,
  roomId: string,
  userId: string,
  anyone: boolean,
): Promise<{ handoff: number; isNew: boolean } | "other" | "gone"> {
  return await database.transaction().execute(async (trx) => {
    const row = await lockConversation(trx, roomId);
    if (!row) return "gone";
    if (!row.taken_at) return { handoff: row.handoff, isNew: false };
    if (row.taken_by !== userId && !anyone) return "other";
    await trx
      .updateTable("veo_agent_conversations")
      .set({ taken_by: null, taken_at: null, last_staff_at: null })
      .where("room_id", "=", roomId)
      .execute();
    await sql`
      update veo_agent_proposals
      set state = 'cancelled', question = null,
          version = version + 1, updated_at = now()
      where room_id = ${roomId}::uuid
        and (state = 'needs_input'
          or (state = 'pending' and message_seq is null))
    `.execute(trx);
    return { handoff: row.handoff, isNew: true };
  });
}

export async function noteStaffMessage(
  database: DatabaseExecutor,
  roomId: string,
  userId: string,
) {
  await database
    .updateTable("veo_agent_conversations")
    .set({ last_staff_at: sql<Date>`clock_timestamp()` })
    .where("room_id", "=", roomId)
    .where("taken_by", "=", userId)
    .execute();
}

/** Whose chat this is and who answers in it now; undefined: nobody does. */
export async function findTaken(database: DatabaseExecutor, roomId: string) {
  return await database
    .selectFrom("veo_agent_conversations as c")
    .innerJoin("users as u", "u.id", "c.user_id")
    .select(["c.user_id", "c.taken_by", "c.handoff", "u.display_name"])
    .where("c.room_id", "=", roomId)
    .where("c.taken_at", "is not", null)
    .executeTakeFirst();
}

/** Chats somebody took over and has not written in for this long. */
export async function idleTakeovers(
  database: DatabaseExecutor,
  minutes: number,
) {
  return await database
    .selectFrom("veo_agent_conversations as c")
    .innerJoin("users as u", "u.id", "c.user_id")
    .select(["c.room_id", "c.taken_by", "c.last_staff_at", "u.display_name"])
    .where("c.taken_at", "is not", null)
    .where(
      "c.last_staff_at",
      "<=",
      sql<Date>`clock_timestamp() - ${minutes} * interval '1 minute'`,
    )
    .limit(200)
    .execute();
}
