/**
 * Leads: people who tapped a link in a message, or replied to one, and have
 * bought nothing since. The same rules for email and WhatsApp.
 */
import type {
  MarketingLeadsQuery,
  MarketingLeadsResponse,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

import { decodeCursor, encodeCursor } from "../../lib/time-cursor.ts";

/** Where a channel keeps its people and messages. */
export interface LeadSource {
  recipients: string;
  messages: string;
  /** The recipient's message. */
  messageId: string;
  /** Email has no replies. */
  repliedAt: string | null;
  /** The person's address in this channel, a column of `users`. */
  contact: "email" | "phone_no";
  /** Who may still be written to; `u` is the person. */
  reachable: () => RawBuilder<unknown>;
}

/** `(user_id, at, tapped, replied, message_id)`, once per person. */
export function leadsQuery(
  source: LeadSource,
  days: number,
): RawBuilder<unknown> {
  const replied = source.repliedAt
    ? sql.ref(`r.${source.repliedAt}`)
    : sql`null::timestamptz`;
  const since = sql`now() - make_interval(days => ${days})`;
  return sql`
    select i.user_id, i.at, i.tapped, i.replied, i.message_id
    from (
      select r.user_id,
        -- Whole milliseconds, so a list's cursor finds its place again.
        date_trunc('milliseconds', max(greatest(r.clicked_at, ${replied}))) as at,
        min(least(r.clicked_at, ${replied})) as first_at,
        bool_or(r.clicked_at is not null) as tapped,
        bool_or(${replied} is not null) as replied,
        (array_agg(r.${sql.ref(source.messageId)}
          order by greatest(r.clicked_at, ${replied}) desc))[1] as message_id
      from ${sql.table(source.recipients)} r
      where r.user_id is not null
        and (r.clicked_at >= ${since} or ${replied} >= ${since})
      group by r.user_id
    ) i
    where not exists (
      select 1 from orders o
      where o.user_id = i.user_id
        and o.status in ('paid', 'partially_refunded')
        and o.paid_at >= i.first_at
    )
  `;
}

const reachableLeads = (source: LeadSource, days: number) => sql`
  from (${leadsQuery(source, days)}) l
  join users u on u.id = l.user_id
  where ${source.reachable()}
`;

export async function countLeads(
  database: DatabaseExecutor,
  source: LeadSource,
  days: number,
): Promise<number> {
  const result = await sql<{ total: string }>`
    select count(*) as total ${reachableLeads(source, days)}
  `.execute(database);
  return Number(result.rows[0]?.total ?? 0);
}

/** Leads, the latest first. */
export async function listLeads(
  database: DatabaseExecutor,
  source: LeadSource,
  query: MarketingLeadsQuery,
): Promise<MarketingLeadsResponse> {
  const after = decodeCursor(query.cursor);
  const result = await sql<{
    user_id: string;
    name: string;
    username: string;
    contact: string | null;
    at: Date;
    tapped: boolean;
    replied: boolean;
    message_id: string;
    message_name: string | null;
  }>`
    select l.*, u.display_name as name, u.username, u.${sql.ref(source.contact)} as contact,
      (select m.name from ${sql.table(source.messages)} m
        where m.id = l.message_id) as message_name
    ${reachableLeads(source, query.days)}
      ${after ? sql`and (l.at, l.user_id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
    order by l.at desc, l.user_id desc
    limit ${query.limit + 1}
  `.execute(database);
  const page = result.rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    leads: page.map((row) => ({
      userId: row.user_id,
      name: row.name,
      username: row.username,
      contact: row.contact,
      tapped: row.tapped,
      replied: row.replied,
      campaignId: row.message_id,
      campaignName: row.message_name ?? "",
      at: row.at.toISOString(),
    })),
    nextCursor:
      result.rows.length > query.limit && last
        ? encodeCursor(last.at, last.user_id)
        : null,
  };
}
