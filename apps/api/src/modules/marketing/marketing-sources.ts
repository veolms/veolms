import type {
  MarketingSources,
  ShortLinkResults,
  SourceResults,
  VisitChannel,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

import { SURPLUS_CAPTURE_ERROR_CODE } from "../commerce/payments/surplus-payment.ts";

/**
 * Visitors and what they bought, by channel, link and WhatsApp template
 * (docs/campaign-tracking.md). Short links show the same figures.
 */

const TOP_ROWS = 50;
/** Sales are added up in this currency only: amounts of two do not add. */
const SALES_CURRENCY = "INR";

type SourceColumn = "channel" | "short_link_id" | "whatsapp_template_id";

/** When the first visit or order source was counted. */
const countingSince = sql<Date | null>`least(
  (select min(created_at) from site_visits),
  (select min(created_at) from order_sources)
)`;

interface ResultRow {
  key: string;
  visitors: string;
  orders: string;
  free_orders: string;
  amount: string;
}

/**
 * `(key, visitors, orders, free_orders, amount)` per value of `column`.
 * Visitors count by when they came, orders by when they were paid. An order
 * brought what it was settled for, less the share refunded; a returned extra
 * payment is no refund of it. By channel, an order made since counting began
 * that has no source row is "direct".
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
  const bought =
    column === "channel"
      ? {
          key: sql`coalesce(s.channel, 'direct')`,
          from: sql`orders o left join order_sources s on s.order_id = o.id`,
          counted: sql`(s.order_id is not null or o.created_at >= ${countingSince})`,
        }
      : {
          key: sql.ref(`s.${column}`),
          from: sql`orders o join order_sources s on s.order_id = o.id`,
          counted: picked(`s.${column}`),
        };
  return sql<ResultRow>`
    with visited as (
      select ${sql.ref(column)} as key, count(distinct visitor_id) as visitors
      from site_visits
      where ${picked(column)} ${within("created_at")}
      group by 1
    ), bought as (
      select ${bought.key} as key,
        count(*) filter (where o.total_amount > 0) as orders,
        count(*) filter (where o.total_amount = 0) as free_orders,
        sum(round(
          coalesce(o.settlement_amount, o.total_amount)::numeric
          * greatest(o.total_amount - coalesce(f.refunded, 0), 0)
          / nullif(o.total_amount, 0)
        )) filter (
          where coalesce(o.settlement_currency, o.currency) = ${SALES_CURRENCY}
        ) as amount
      from ${bought.from}
      left join lateral (
        select sum(r.amount) as refunded from refunds r
        where r.order_id = o.id and r.status = 'processed'
          and not exists (
            select 1 from payments xp
            where xp.id = r.payment_id
              and xp.error_code = ${SURPLUS_CAPTURE_ERROR_CODE}
          )
      ) f on true
      where o.status in ('paid', 'partially_refunded')
        and ${bought.counted} ${within("o.paid_at")}
      group by 1
    )
    select key, coalesce(v.visitors, 0) as visitors,
      coalesce(b.orders, 0) as orders,
      coalesce(b.free_orders, 0) as free_orders,
      coalesce(b.amount, 0) as amount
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
    currency: SALES_CURRENCY,
  },
  freeOrders: Number(row.free_orders),
});

export const NO_LINK_RESULTS: ShortLinkResults & { amount: number } = {
  visitors: 0,
  orders: 0,
  freeOrders: 0,
  amount: 0,
  currency: SALES_CURRENCY,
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
      select * from (
        select r.*, l.channel, coalesce(l.path, '') as path,
          case when l.id is null then gone.short_link_label else l.name end as name,
          row_number() over (partition by l.channel ${mostSalesFirst}) as place
        from (${resultsBy("short_link_id", { days })}) r
        left join short_links l on l.id = r.key
        -- A deleted link is shown by the label its newest order kept.
        left join lateral (
          select s.short_link_label from order_sources s
          where l.id is null and s.short_link_id = r.key
          order by s.created_at desc limit 1
        ) gone on true
      ) r
      -- The top of each channel: the page shows one channel's links at a time.
      where r.place <= ${TOP_ROWS}
      ${mostSalesFirst}
    `.execute(database),
  ]);
  const [templates, first] = await Promise.all([
    sql<ResultRow & { name: string; language: string }>`
      select r.*, t.name, t.language
      from (${resultsBy("whatsapp_template_id", { days })}) r
      join whatsapp_templates t on t.id = r.key
      ${mostSalesFirst} limit ${TOP_ROWS}
    `.execute(database),
    sql<{ since: Date | null }>`select ${countingSince} as since`.execute(
      database,
    ),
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
