import { SUPPORT_MAX_REPEATS } from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import { sql, type Kysely } from "kysely";

/**
 * Repeats: the video player's "Report" button writes the whole report, so one
 * student can send the same error many times. Those are one row in the team's
 * list; every report stays in the database. To show each on its own row again,
 * let `repeatKey` be `t.id::text`.
 */

/**
 * What `videoProblemReport.ts` (web) writes, from its first line to its last.
 * The first group is the error's code, the second its message, the third the
 * server's answer to the refused request, when there was one.
 */
const PLAYER_REPORT =
  "^Video error reported by the learner from the player\\.\\n\\nLesson: [^\\n]*\\nPage: [^\\n]*\\nError: ([^ \\n]+) \\([^)\\n]*\\): ([^\\n]*)(?:\\nHTTP status: (\\d+))?";
const PLAYER_REPORT_END =
  "The screenshot and the full request list are attached (video-report.json).";

/** The error in one sentence, or null for anything a person wrote. */
export function playerReportText(content: string): string | null {
  if (!content.endsWith(PLAYER_REPORT_END)) return null;
  const message = new RegExp(PLAYER_REPORT, "u").exec(content)?.[2]?.trim();
  return message ? `Video player: ${message}` : null;
}

/**
 * The error's code in a player report with the server's answer, when the
 * report has one ("SHAKA_1001 403"): one code stands for every refused
 * request. Null in anything a person wrote. For a query: `content` is a
 * column or a value.
 */
export const playerErrorCode = (content: unknown) =>
  sql<string | null>`(
    select found[1] || coalesce(' ' || found[3], '')
    from regexp_match(${content}, ${PLAYER_REPORT}::text) found
  )`;

/**
 * Tickets with the same key are one row: the same error in the same words
 * (the report's fifth line), student and lesson (its third),
 * and the same status, category, priority and helper, so that the row says
 * only what is true of each. Once anyone wrote in one (a reply, a note), it
 * is a row of its own. For a query with `support_tickets as t`.
 */
export const repeatKey = sql<string>`case
  when t.kind = 'problem'
    and right(t.content, ${PLAYER_REPORT_END.length}::int) = ${PLAYER_REPORT_END}::text
    and t.content ~ ${PLAYER_REPORT}::text
    and not exists (
      select 1 from support_messages written where written.ticket_id = t.id
    )
  then jsonb_build_array(
    t.user_id,
    split_part(coalesce(t.page_path, ''), '?', 1),
    coalesce(t.page_label, ''),
    split_part(t.content, chr(10), 3),
    split_part(t.content, chr(10), 5),
    t.status, t.category, t.priority, t.assignee_id
  )::text
  else t.id::text
end`;

/**
 * More than one change can take are several rows: counted from the oldest, so
 * that a new report does not move the others. Goes with `repeatKey`.
 */
export const repeatPart = sql<string>`(row_number() over (
  partition by ${repeatKey} order by t.created_at, t.id
) - 1) / ${SUPPORT_MAX_REPEATS}::int`;

/** All reports of this one's row, the newest first; none when it is alone. */
export async function listRepeats(
  database: DatabaseExecutor,
  ticket: { id: string; user_id: string },
): Promise<{ id: string; number: number }[]> {
  const { rows } = await sql<{ id: string; number: string }>`
    with mine as (
      select t.id, t.number, t.created_at, ${repeatKey} as key,
        ${repeatPart} as part
      from support_tickets t
      where t.user_id = ${ticket.user_id}::uuid
    )
    select id, number from mine
    where (key, part) = (
      select key, part from mine where id = ${ticket.id}::uuid
    )
    order by created_at desc, id desc
  `.execute(database);
  return rows.length > 1
    ? rows.map(({ id, number }) => ({ id, number: Number(number) }))
    : [];
}

/** Whether these tickets are all repeats of one another. */
export async function areRepeats(
  database: DatabaseExecutor,
  ticketIds: readonly string[],
): Promise<boolean> {
  const rows = await database
    .selectFrom("support_tickets as t")
    .select(repeatKey.as("key"))
    .where("t.id", "in", ticketIds)
    .execute();
  return (
    rows.length === ticketIds.length &&
    new Set(rows.map((row) => row.key)).size === 1
  );
}

/**
 * The team opened a row: its repeats are read too. One that came in after the
 * opened one was not part of that row yet, and stays new.
 */
export async function markRepeatsRead(
  database: Kysely<Database>,
  ticket: { id: string; user_id: string },
) {
  await database.transaction().execute(async (trx) => {
    // Locked first: an answer being written in one of them is then seen by
    // the statement below, which leaves that report new.
    const unread = await trx
      .selectFrom("support_tickets")
      .select("id")
      .where("user_id", "=", ticket.user_id)
      .where("staff_unread", "=", true)
      .orderBy("id")
      .forUpdate()
      .execute();
    if (unread.length === 0) return;
    await sql`
    update support_tickets set staff_unread = false
    where staff_unread and id in (
      select id from (
        select t.id, t.created_at, ${repeatKey} as key
        from support_tickets t
        where t.user_id = ${ticket.user_id}::uuid
      ) mine
      where (created_at, id) <= (
          select created_at, id from support_tickets where id = ${ticket.id}::uuid
        )
        and key = (
          select ${repeatKey} from support_tickets t where t.id = ${ticket.id}::uuid
        )
    )
  `.execute(trx);
  });
}
