import type {
  MarketingAnalytics,
  MarketingBestCampaign,
  MarketingDayCounts,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

import {
  READ,
  SENT,
  overview as whatsAppOverview,
} from "../whatsapp-marketing/campaigns.repository.ts";
import { WHATSAPP } from "../whatsapp-marketing/whatsapp-audience.ts";
import { EMAIL } from "./marketing-audience.ts";
import type { MarketingChannel } from "./marketing-channel.ts";
import { salesByMessage } from "./marketing-sales.ts";
import { overview as emailOverview } from "./marketing.repository.ts";

const BEST_SHOWN = 10;

type ChannelName = MarketingBestCampaign["channel"];

const CHANNELS: Record<
  ChannelName,
  {
    channel: MarketingChannel;
    sent: RawBuilder<unknown>;
    opened: RawBuilder<unknown>;
    automationKey: RawBuilder<unknown>;
  }
> = {
  email: {
    channel: EMAIL,
    sent: sql`r.status = 'sent'`,
    opened: sql`(r.opened_at is not null or r.clicked_at is not null)`,
    automationKey: sql`m.automation_key`,
  },
  whatsapp: {
    channel: WHATSAPP,
    sent: SENT,
    opened: READ,
    automationKey: sql`null::text`,
  },
};

type Counts = Record<keyof MarketingDayCounts, string>;

const countsOf = (row: Counts): MarketingDayCounts => ({
  sent: Number(row.sent),
  opened: Number(row.opened),
  clicked: Number(row.clicked),
});

const countColumns = (name: ChannelName) => sql`
  count(*) filter (where ${CHANNELS[name].sent}) as sent,
  count(*) filter (where ${CHANNELS[name].opened}) as opened,
  count(r.clicked_at) as clicked
`;

const since = (days: number) => sql`(now() - make_interval(days => ${days}))`;

async function countsByDay(
  database: DatabaseExecutor,
  name: ChannelName,
  days: number,
  timeZone: string,
) {
  const result = await sql<Counts & { day: string }>`
    with counts as (
      select (r.sent_at at time zone ${timeZone})::date as day,
        ${countColumns(name)}
      from ${sql.table(CHANNELS[name].channel.recipients)} r
      where r.sent_at >= ${since(days)}
      group by 1
    )
    select to_char(d, 'YYYY-MM-DD') as day, coalesce(c.sent, 0) as sent,
      coalesce(c.opened, 0) as opened, coalesce(c.clicked, 0) as clicked
    from generate_series(
      (${since(days)} at time zone ${timeZone})::date,
      (now() at time zone ${timeZone})::date,
      interval '1 day'
    ) d
    left join counts c on c.day = d::date
    order by d
  `.execute(database);
  return result.rows.map((row) => ({ day: row.day, counts: countsOf(row) }));
}

async function bestOf(
  database: DatabaseExecutor,
  name: ChannelName,
  days: number,
): Promise<Omit<MarketingBestCampaign, "sales">[]> {
  const { channel, automationKey } = CHANNELS[name];
  const result = await sql<
    Counts & {
      id: string;
      name: string;
      automation_key: string | null;
      sent_at: Date;
    }
  >`
    select m.id, m.name, ${automationKey} as automation_key,
      max(r.sent_at) as sent_at, ${countColumns(name)}
    from ${sql.table(channel.recipients)} r
    join ${sql.table(channel.messages)} m
      on m.id = r.${sql.ref(channel.messageId)}
    where r.sent_at >= ${since(days)}
    group by m.id
    order by clicked desc, opened desc, sent desc, m.id
    limit ${BEST_SHOWN}
  `.execute(database);
  return result.rows.map((row) => ({
    channel: name,
    id: row.id,
    name: row.name,
    automationKey: row.automation_key,
    sentAt: row.sent_at.toISOString(),
    ...countsOf(row),
  }));
}

/**
 * Both channels over the last `days` days. A few queries at a time: the page
 * is looked at now and then, and must not hold up what people do meanwhile.
 */
export async function marketingAnalytics(
  database: DatabaseExecutor,
  { days, timeZone }: { days: number; timeZone: string },
): Promise<MarketingAnalytics> {
  const email = await emailOverview(database, days);
  const whatsapp = await whatsAppOverview(database, days);
  const [emailDays, whatsAppDays] = await Promise.all([
    countsByDay(database, "email", days, timeZone),
    countsByDay(database, "whatsapp", days, timeZone),
  ]);
  const found = await Promise.all([
    bestOf(database, "email", days),
    bestOf(database, "whatsapp", days),
  ]);
  const best = found
    .flat()
    .sort(
      (a, b) => b.clicked - a.clicked || b.opened - a.opened || b.sent - a.sent,
    )
    .slice(0, BEST_SHOWN);
  const idsOf = (name: ChannelName) =>
    best.filter(({ channel }) => channel === name).map(({ id }) => id);
  const sales = {
    email: await salesByMessage(database, EMAIL, idsOf("email")),
    whatsapp: await salesByMessage(database, WHATSAPP, idsOf("whatsapp")),
  };
  return {
    email,
    whatsapp,
    days: emailDays.map(({ day, counts }, index) => ({
      day,
      email: counts,
      // The same days, unless midnight passed between the two.
      whatsapp: whatsAppDays[index]?.counts ?? {
        sent: 0,
        opened: 0,
        clicked: 0,
      },
    })),
    best: best.map((campaign) => ({
      ...campaign,
      sales: sales[campaign.channel].get(campaign.id) ?? {
        orders: 0,
        amount: 0,
        currency: "INR",
      },
    })),
  };
}
