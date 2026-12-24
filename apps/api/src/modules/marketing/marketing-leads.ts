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
import {
  personMatches,
  withReach,
  type MarketingChannel,
  type ReachedPerson,
} from "./marketing-channel.ts";

/**
 * `(user_id, person_id, person_name, address, id, at, tapped, replied,
 * message_id)`, once per person. Someone from outside who has made an
 * account since is that student.
 */
export function leadsQuery(
  channel: MarketingChannel,
  days: number,
): RawBuilder<unknown> {
  const replied = channel.repliedAt
    ? sql.ref(`r.${channel.repliedAt}`)
    : sql`null::timestamptz`;
  const address = sql.ref(`r.${channel.contact}`);
  const since = sql`now() - make_interval(days => ${days})`;
  const latest = sql`order by greatest(r.clicked_at, ${replied}) desc`;
  return sql`
    select i.*, coalesce(i.user_id, i.person_id) as id
    from (
      select coalesce(r.user_id, a.id) as user_id,
        (array_agg(r.person_id ${latest}) filter (where r.person_id is not null))[1] as person_id,
        (array_agg(r.person_name ${latest}) filter (where r.person_name is not null))[1] as person_name,
        (array_agg(${address} ${latest}))[1] as address,
        -- Whole milliseconds, so a list's cursor finds its place again.
        date_trunc('milliseconds', max(greatest(r.clicked_at, ${replied}))) as at,
        min(least(r.clicked_at, ${replied})) as first_at,
        bool_or(r.clicked_at is not null) as tapped,
        bool_or(${replied} is not null) as replied,
        (array_agg(r.${sql.ref(channel.messageId)} ${latest}))[1] as message_id
      from ${sql.table(channel.recipients)} r
      left join users a on r.user_id is null
        and a.${sql.ref(channel.contact)} = ${address}
      where (r.user_id is not null or r.person_id is not null)
        and (r.clicked_at >= ${since} or ${replied} >= ${since})
      group by coalesce(r.user_id, a.id),
        case when coalesce(r.user_id, a.id) is null then ${address} end
    ) i
    where not exists (
      select 1 from orders o
      where o.user_id = i.user_id
        and o.status in ('paid', 'partially_refunded')
        and o.paid_at >= i.first_at
    )
  `;
}

const reachableLeads = (channel: MarketingChannel, days: number) => sql`
  from (${withReach(channel, leadsQuery(channel, days))}) l
  where l.left_out is null
`;

export async function countLeads(
  database: DatabaseExecutor,
  channel: MarketingChannel,
  days: number,
): Promise<number> {
  const result = await sql<{ total: string }>`
    select count(*) as total ${reachableLeads(channel, days)}
  `.execute(database);
  return Number(result.rows[0]?.total ?? 0);
}

/** Leads, the latest first. */
export async function listLeads(
  database: DatabaseExecutor,
  channel: MarketingChannel,
  query: MarketingLeadsQuery,
): Promise<MarketingLeadsResponse> {
  const after = decodeCursor(query.cursor);
  const result = await sql<
    ReachedPerson & {
      id: string;
      at: Date;
      tapped: boolean;
      replied: boolean;
      message_id: string;
      message_name: string | null;
    }
  >`
    select l.*,
      (select m.name from ${sql.table(channel.messages)} m
        where m.id = l.message_id) as message_name
    ${reachableLeads(channel, query.days)}
      and ${personMatches(query.search, {
        name: "l.name",
        username: "l.username",
        contact: "l.contact",
      })}
      ${after ? sql`and (l.at, l.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
    order by l.at desc, l.id desc
    limit ${query.limit + 1}
  `.execute(database);
  const page = result.rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    leads: page.map((row) => ({
      id: row.id,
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
        ? encodeCursor(last.at, last.id)
        : null,
  };
}
