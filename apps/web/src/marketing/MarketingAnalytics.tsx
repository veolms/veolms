import type {
  MarketingAnalytics as Analytics,
  MarketingBestCampaign,
  MarketingDayCounts,
  MarketingOverview,
  MarketingPeriod,
  MarketingSources,
} from "@veolms/contracts";
import {
  DEFAULT_MARKETING_PERIOD,
  MARKETING_PERIODS,
  marketingAutomationKeySchema,
} from "@veolms/contracts";
import {
  DataTable,
  FunnelList,
  SeriesChart,
  downloadCsv,
  formatTrendDate,
  formatWholeNumber,
  type DataTableColumn,
  type KpiTone,
} from "@veolms/analytics-ui";
import { ChartBarIcon as ChartBar } from "@phosphor-icons/react/ChartBar";
import { ChecksIcon as Checks } from "@phosphor-icons/react/Checks";
import { CursorClickIcon as CursorClick } from "@phosphor-icons/react/CursorClick";
import { DownloadSimpleIcon as Download } from "@phosphor-icons/react/DownloadSimple";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { ShoppingBagIcon as ShoppingBag } from "@phosphor-icons/react/ShoppingBag";
import { WhatsappLogoIcon as WhatsappLogo } from "@phosphor-icons/react/WhatsappLogo";
import { useMemo, useState } from "react";
import { Link } from "react-router";

import { Button } from "../components/Button";
import { FilterChips } from "../components/FilterChips";
import { PageHeading } from "../components/PageHeading";
import { cn } from "../lib/utils";
import { formatCurrency } from "../orders/orderHelpers";
import type { NavigateTo } from "../routing/navigation";
import {
  useMarketingAnalytics,
  useMarketingSources,
} from "../services/marketing";
import { ThemedSelect } from "../ThemedSelect";
import { surfaceClass } from "../workshops/workshopHelpers";
import { orderCount, percentOf } from "./campaign/ResultsCard";
import {
  MARKETING_PATH,
  campaignPathOf,
  formatCount,
  formatWhen,
  leadsPathOf,
  marketingAutomationPath,
  type MarketingChannel,
} from "./marketingHelpers";
import { PERIOD_OPTIONS } from "./MarketingOverviewCard";
import { NumbersSkeleton } from "./MarketingSkeletons";
import { sourceSections } from "./sources/sourceExport";
import { BuyerSources } from "./sources/BuyerSources";
import {
  CardHeader,
  EmptyState,
  LoadFailed,
  dividerClass,
} from "./marketingUi";
import { useAddressFilters } from "../components/useAddressFilters";

const CHANNELS = {
  email: {
    label: "Email",
    Icon: EnvelopeSimple,
    tone: "blue",
    opened: "Opened",
    stopped: "Unsubscribed",
  },
  whatsapp: {
    label: "WhatsApp",
    Icon: WhatsappLogo,
    tone: "emerald",
    opened: "Read",
    stopped: "Stopped offers",
  },
} as const satisfies Record<
  MarketingChannel,
  {
    label: string;
    Icon: typeof EnvelopeSimple;
    tone: KpiTone;
    opened: string;
    stopped: string;
  }
>;

const MEASURES = [
  { id: "sent", label: "Sent" },
  { id: "opened", label: "Opened" },
  { id: "clicked", label: "Clicked" },
] as const satisfies readonly {
  id: keyof MarketingDayCounts;
  label: string;
}[];

const FILTER_KEYS = ["days", "channel"] as const;

const CLICK_ORDERS = "Ordered within 7 days of a click";

const isChannelUsed = ({ sent, failed }: MarketingOverview) =>
  sent + failed > 0;

function pathOf({ channel, id, automationKey }: MarketingBestCampaign) {
  const automation = marketingAutomationKeySchema.safeParse(automationKey);
  return automation.success
    ? marketingAutomationPath(automation.data)
    : campaignPathOf(channel, id);
}

/** From sent to bought, for one channel. */
function ChannelCard({
  channel,
  overview,
  days,
}: {
  channel: MarketingChannel;
  overview: MarketingOverview;
  days: MarketingPeriod;
}) {
  const { label, Icon, tone, opened, stopped } = CHANNELS[channel];
  const { sales } = overview;
  const icon = (Step: typeof Send) => <Step size={14} weight="bold" />;
  const facts = [
    {
      label: "Sales",
      value: formatCurrency(sales.amount, sales.currency),
    },
    {
      label: "Leads",
      value: formatCount(overview.leads),
      to: `${leadsPathOf(channel)}?days=${days}`,
    },
    { label: stopped, value: formatCount(overview.stopped) },
    { label: "Failed", value: formatCount(overview.failed) },
  ];
  return (
    <section
      aria-label={label}
      className={cn(
        surfaceClass,
        "grid min-w-0 content-start gap-4 p-4 sm:p-5",
      )}
    >
      <h2 className="m-0 flex items-center gap-2 text-base font-bold tracking-tight text-(--text)">
        <Icon size={20} className="text-(--accent)" aria-hidden="true" />
        {label}
      </h2>
      {isChannelUsed(overview) ? (
        <>
          <FunnelList
            rows={[
              { label: "Sent", value: overview.sent, icon: icon(Send) },
              ...(overview.delivered === null
                ? []
                : [
                    {
                      label: "Delivered",
                      value: overview.delivered,
                      icon: icon(Checks),
                    },
                  ]),
              { label: opened, value: overview.opened, icon: icon(Eye) },
              {
                label: "Clicked",
                value: overview.clicked,
                icon: icon(CursorClick),
              },
              { label: "Orders", value: sales.orders, icon: icon(ShoppingBag) },
            ].map((row) => ({ ...row, tone }))}
          />
          <p className="-mt-2 mb-0 text-xs text-(--muted)">
            Orders: {CLICK_ORDERS.toLowerCase()}.
          </p>
          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            {facts.map((fact) => (
              <div key={fact.label} className="min-w-0">
                <dt className="text-xs font-medium text-(--muted)">
                  {fact.label}
                </dt>
                <dd className="m-0 mt-0.5 text-lg font-bold tracking-tight break-words text-(--text)">
                  {fact.to ? (
                    <Link
                      to={fact.to}
                      className="rounded text-(--accent) no-underline hover:underline focus-visible:outline-2 focus-visible:outline-(--accent)"
                    >
                      {fact.value}
                    </Link>
                  ) : (
                    fact.value
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="m-0 py-10 text-center text-[13px] text-(--muted)">
          Nothing sent in this period.
        </p>
      )}
    </section>
  );
}

const withShare = (part: number, sent: number) => (
  <>
    <span className="font-semibold text-(--text)">{formatCount(part)}</span>{" "}
    {percentOf(part, sent)}
  </>
);

const BEST_COLUMNS: DataTableColumn<MarketingBestCampaign>[] = [
  {
    key: "name",
    header: "Campaign",
    render: (row) => {
      const { Icon, label } = CHANNELS[row.channel];
      return (
        <div className="flex min-w-0 items-start gap-2.5">
          <Icon
            size={18}
            aria-label={label}
            className="mt-0.5 shrink-0 text-(--muted)"
          />
          <div className="min-w-0">
            <Link
              to={pathOf(row)}
              className="rounded font-semibold break-words text-(--text) no-underline hover:text-(--accent) focus-visible:outline-2 focus-visible:outline-(--accent)"
            >
              {row.name}
            </Link>
            <p className="m-0 text-xs text-(--muted)">
              {formatWhen(row.sentAt)}
            </p>
          </div>
        </div>
      );
    },
  },
  {
    key: "sent",
    header: "Sent",
    numeric: true,
    hideOnPhone: true,
    render: (row) => formatCount(row.sent),
  },
  {
    key: "opened",
    header: "Opened",
    numeric: true,
    hideOnPhone: true,
    render: (row) => withShare(row.opened, row.sent),
  },
  {
    key: "clicked",
    header: "Clicked",
    numeric: true,
    render: (row) => withShare(row.clicked, row.sent),
  },
  {
    key: "sales",
    header: "Sales",
    numeric: true,
    render: ({ sales }) =>
      sales.orders ? (
        <>
          <span className="font-semibold text-(--text)">
            {formatCurrency(sales.amount, sales.currency)}
          </span>
          <span className="block text-xs">{orderCount(sales.orders)}</span>
        </>
      ) : (
        "–"
      ),
  },
];

function download(
  { days, best }: Analytics,
  sources: MarketingSources | undefined,
  period: MarketingPeriod,
) {
  const channels = ["email", "whatsapp"] as const;
  downloadCsv(`marketing-last-${period}-days.csv`, [
    {
      title: "By day",
      headers: [
        "Day",
        ...channels.flatMap((channel) =>
          MEASURES.map(({ label }) => `${CHANNELS[channel].label} ${label}`),
        ),
      ],
      rows: days.map((day) => [
        day.day,
        ...channels.flatMap((channel) =>
          MEASURES.map(({ id }) => day[channel][id]),
        ),
      ]),
    },
    {
      title: "Best campaigns",
      headers: ["Campaign", "By", "Sent", "Opened", "Clicked", "Orders"],
      rows: best.map((row) => [
        row.name,
        CHANNELS[row.channel].label,
        row.sent,
        row.opened,
        row.clicked,
        row.sales.orders,
      ]),
    },
    ...(sources ? sourceSections(sources) : []),
  ]);
}

function Numbers({ data, days }: { data: Analytics; days: MarketingPeriod }) {
  const [measure, setMeasure] = useState<keyof MarketingDayCounts>("sent");
  const points = useMemo(
    () =>
      data.days.map((day) => ({
        label: formatTrendDate(day.day),
        email: day.email[measure],
        whatsapp: day.whatsapp[measure],
      })),
    [data.days, measure],
  );
  if (!isChannelUsed(data.email) && !isChannelUsed(data.whatsapp)) {
    return (
      <section className={surfaceClass}>
        <EmptyState
          icon={ChartBar}
          title="Nothing sent in this period"
          text="Send a campaign, or look at a longer period."
        />
      </section>
    );
  }
  return (
    <>
      <div className="grid gap-5 lg:grid-cols-2">
        <ChannelCard channel="email" overview={data.email} days={days} />
        <ChannelCard channel="whatsapp" overview={data.whatsapp} days={days} />
      </div>
      <section aria-label="Day by day" className={cn(surfaceClass, "min-w-0")}>
        <CardHeader title="Day by day" description="By the day it was sent.">
          <FilterChips
            ariaLabel="Show"
            value={measure}
            onChange={setMeasure}
            items={MEASURES}
          />
        </CardHeader>
        <div className="p-4 sm:px-7 sm:pb-6">
          <SeriesChart
            data={points}
            series={(["email", "whatsapp"] as const).map((channel) => ({
              key: channel,
              name: CHANNELS[channel].label,
              tone: CHANNELS[channel].tone,
              format: formatWholeNumber,
            }))}
          />
        </div>
      </section>
      <section
        aria-label="Best campaigns"
        className={cn(surfaceClass, "min-w-0")}
      >
        <CardHeader
          title="Best campaigns"
          description={`Most clicked first. ${CLICK_ORDERS}.`}
        />
        <div className="px-4 py-2 sm:px-7 sm:pb-4">
          <DataTable
            rows={data.best}
            columns={BEST_COLUMNS}
            rowKey={(row) => row.id}
          />
        </div>
      </section>
    </>
  );
}

/** Where buyers come from, then email and WhatsApp side by side. */
export function MarketingAnalytics({
  onNavigatePage,
}: {
  onNavigatePage?: NavigateTo;
}) {
  const [values, setValues] = useAddressFilters(FILTER_KEYS);
  const days =
    MARKETING_PERIODS.find((period) => String(period) === values.days) ??
    DEFAULT_MARKETING_PERIOD;
  const analytics = useMarketingAnalytics(days);
  const { data } = analytics;
  const sources = useMarketingSources(days);
  const stale = analytics.isPlaceholderData || sources.isPlaceholderData;
  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-5"
      aria-labelledby="marketing-analytics-title"
      aria-busy={stale}
    >
      <header
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 border-b pb-4",
          dividerClass,
        )}
      >
        <PageHeading
          id="marketing-analytics-title"
          title="Marketing analytics"
          onNavigateBack={() => onNavigatePage?.(MARKETING_PATH)}
          copyClassName="min-w-0"
        />
        <div className="flex items-center gap-2">
          <div className="w-40 shrink-0">
            <ThemedSelect
              value={String(days)}
              onValueChange={(next) => setValues({ days: next })}
              options={PERIOD_OPTIONS}
              ariaLabel="Period"
              triggerClassName="h-10 w-full rounded-lg px-3 text-[13px]"
            />
          </div>
          <Button
            variant="quiet"
            disabled={!data || stale || sources.isPending}
            onClick={() => data && download(data, sources.data, days)}
          >
            <Download size={16} />
            CSV
          </Button>
        </div>
      </header>
      <BuyerSources
        query={sources}
        days={days}
        channel={values.channel}
        onChannel={(channel) => setValues({ channel })}
        onNavigatePage={onNavigatePage}
      />
      {data ? (
        <div
          className={cn(
            "grid min-w-0 gap-5 transition-opacity",
            analytics.isPlaceholderData && "opacity-60",
          )}
        >
          <Numbers data={data} days={days} />
        </div>
      ) : analytics.isError ? (
        <section className={surfaceClass}>
          <LoadFailed
            text="The numbers couldn’t load."
            onRetry={() => void analytics.refetch()}
          />
        </section>
      ) : (
        <NumbersSkeleton />
      )}
    </main>
  );
}
