import type {
  MarketingSources,
  ShortLinkResults,
  SourceResults,
  VisitChannel,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

/**
 * Visitors and what they bought, by channel, link and WhatsApp template
 * (docs/campaign-tracking.md). Short links show the same figures.
 */

const TOP_ROWS = 50;

type SourceColumn = "channel" | "short_link_id" | "whatsapp_template_id";

interface ResultRow {
  key: string;
  visitors: string;
  orders: string;
  free_orders: string;
  amount: string;
  currency: string | null;
}

/**
 * `(key, visitors, orders, free_orders, amount, currency)` per value of
 * `column`. Visitors count by when they came, orders by when they were paid.
 * An order brought what it was settled for, less the share refunded.
 */
function resultsBy(
  column: SourceColumn,
  { days, keys }: { days?: number; keys?: readonly string[] },
): RawBuilder<ResultRow> {
  const within = (time: string) =>
    days
      ? sql`and ${sql.ref(time)} >= now() - make_interval(days => ${days})`
      : sql``;
  const picked = (key: string) =>
    keys
      ? sql`${sql.ref(key)} = any(${sql.val(keys)}::uuid[])`
      : sql`${sql.ref(key)} is not null`;
  return sql<ResultRow>`
    with visited as (
      select ${sql.ref(column)} as key, count(distinct visitor_id) as visitors
      from site_visits
      where ${picked(column)} ${within("created_at")}
      group by 1
    ), bought as (
      select ${sql.ref(`s.${column}`)} as key,
        count(*) filter (where o.total_amount > 0) as orders,
        count(*) filter (where o.total_amount = 0) as free_orders,
        sum(round(
          coalesce(o.settlement_amount, o.total_amount)::numeric
          * greatest(o.total_amount - coalesce(f.refunded, 0), 0)
          / nullif(o.total_amount, 0)
        )) as amount,
        min(coalesce(o.settlement_currency, o.currency))
          filter (where o.total_amount > 0) as currency
      from order_sources s
      join orders o on o.id = s.order_id
        and o.status in ('paid', 'partially_refunded')
      left join lateral (
        select sum(amount) as refunded from refunds
        where order_id = o.id and status = 'processed'
      ) f on true
      where ${picked(`s.${column}`)} ${within("o.paid_at")}
      group by 1
    )
    select key, coalesce(v.visitors, 0) as visitors,
      coalesce(b.orders, 0) as orders,
      coalesce(b.free_orders, 0) as free_orders,
      coalesce(b.amount, 0) as amount, b.currency
    from visited v
    full join bought b using (key)
  `;
}

const mostSalesFirst = sql`order by r.amount desc, r.orders desc, r.visitors desc, r.key`;

const resultsOf = (row: ResultRow): SourceResults => ({
  visitors: Number(row.visitors),
  sales: {
    orders: Number(row.orders),
    amount: Number(row.amount),
    currency: row.currency ?? "INR",
  },
  freeOrders: Number(row.free_orders),
});

export const NO_LINK_RESULTS: ShortLinkResults & { amount: number } = {
  visitors: 0,
  orders: 0,
  freeOrders: 0,
  amount: 0,
  currency: "INR",
};

/** Since each link was made. Ones with nothing yet are left out. */
export async function linkResults(
  database: DatabaseExecutor,
  linkIds: readonly string[],
): Promise<Map<string, typeof NO_LINK_RESULTS>> {
  if (!linkIds.length) return new Map();
  const { rows } = await resultsBy("short_link_id", { keys: linkIds }).execute(
    database,
  );
  return new Map(
    rows.map((row) => {
      const { visitors, sales, freeOrders } = resultsOf(row);
      return [row.key, { visitors, freeOrders, ...sales }];
    }),
  );
}

export async function marketingSources(
  database: DatabaseExecutor,
  days: number,
): Promise<MarketingSources> {
  // Two queries at a time, as marketing analytics does.
  const [channels, links] = await Promise.all([
    sql<ResultRow & { key: VisitChannel }>`
      select r.* from (${resultsBy("channel", { days })}) r ${mostSalesFirst}
    `.execute(database),
    sql<
      ResultRow & {
        name: string | null;
        path: string;
        channel: VisitChannel | null;
      }
    >`
      select r.*, l.name, l.path, l.channel
      from (${resultsBy("short_link_id", { days })}) r
      join short_links l on l.id = r.key
      ${mostSalesFirst} limit ${TOP_ROWS}
    `.execute(database),
  ]);
  const [templates, first] = await Promise.all([
    sql<ResultRow & { name: string; language: string }>`
      select r.*, t.name, t.language
      from (${resultsBy("whatsapp_template_id", { days })}) r
      join whatsapp_templates t on t.id = r.key
      ${mostSalesFirst} limit ${TOP_ROWS}
    `.execute(database),
    sql<{ since: Date | null }>`
      select least(
        (select min(created_at) from site_visits),
        (select min(created_at) from order_sources)
      ) as since
    `.execute(database),
  ]);
  return {
    since: first.rows[0]?.since?.toISOString() ?? null,
    channels: channels.rows.map((row) => ({
      channel: row.key,
      ...resultsOf(row),
    })),
    links: links.rows.map((row) => ({
      id: row.key,
      name: row.name,
      path: row.path,
      channel: row.channel,
      ...resultsOf(row),
    })),
    templates: templates.rows.map((row) => ({
      id: row.key,
      name: row.name,
      language: row.language,
      ...resultsOf(row),
    })),
  };
}
