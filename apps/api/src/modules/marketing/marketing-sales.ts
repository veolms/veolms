import type { MarketingSales } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

import type { MarketingChannel } from "./marketing-channel.ts";

/**
 * `(user_id, clicked_at, message_id)` of the clicks `where` picks (`r` is the
 * recipient). Someone from outside who made an account since is that person.
 */
export const clicksQuery = (
  channel: MarketingChannel,
  where: RawBuilder<unknown>,
) => sql`
  select coalesce(r.user_id, a.id) as user_id, r.clicked_at,
    r.${sql.ref(channel.messageId)} as message_id
  from ${sql.table(channel.recipients)} r
  left join users a on r.user_id is null
    and a.${sql.ref(channel.contact)} = r.${sql.ref(channel.contact)}
  where r.clicked_at is not null and ${where}
`;

/**
 * Paid orders within 7 days after a click. `clicks` selects
 * `(user_id, clicked_at)`. An order counts once, however many messages led
 * to it; one paid in another currency counts as what it was settled for.
 */
export async function salesAfter(
  database: DatabaseExecutor,
  clicks: RawBuilder<unknown>,
): Promise<MarketingSales> {
  const result = await sql<{
    orders: string;
    amount: string;
    currency: string | null;
  }>`
    with clicks as (${clicks})
    select count(*) as orders,
      coalesce(sum(coalesce(o.settlement_amount, o.total_amount)), 0) as amount,
      min(coalesce(o.settlement_currency, o.currency)) as currency
    from orders o
    where o.status in ('paid', 'partially_refunded')
      and o.user_id in (select user_id from clicks)
      and exists (
        select 1 from clicks c
        where c.user_id = o.user_id
          and o.paid_at >= c.clicked_at
          and o.paid_at < c.clicked_at + interval '7 days'
      )
  `.execute(database);
  const row = result.rows[0];
  return {
    orders: Number(row?.orders ?? 0),
    amount: Number(row?.amount ?? 0),
    currency: row?.currency ?? "INR",
  };
}

/** The same for each of some messages. Ones without a sale are left out. */
export async function salesByMessage(
  database: DatabaseExecutor,
  channel: MarketingChannel,
  messageIds: readonly string[],
): Promise<Map<string, MarketingSales>> {
  if (!messageIds.length) return new Map();
  const picked = sql`r.${sql.ref(channel.messageId)} = any(${sql.val(messageIds)}::uuid[])`;
  const result = await sql<{
    message_id: string;
    orders: string;
    amount: string;
    currency: string;
  }>`
    with clicks as (${clicksQuery(channel, picked)}), bought as (
      select distinct c.message_id, o.id,
        coalesce(o.settlement_amount, o.total_amount) as amount,
        coalesce(o.settlement_currency, o.currency) as currency
      from clicks c
      join orders o on o.user_id = c.user_id
        and o.status in ('paid', 'partially_refunded')
        and o.paid_at >= c.clicked_at
        and o.paid_at < c.clicked_at + interval '7 days'
    )
    select message_id, count(*) as orders, sum(amount) as amount,
      min(currency) as currency
    from bought
    group by message_id
  `.execute(database);
  return new Map(
    result.rows.map((row) => [
      row.message_id,
      {
        orders: Number(row.orders),
        amount: Number(row.amount),
        currency: row.currency,
      },
    ]),
  );
}
