import {
  DEFAULT_MARKETING_PERIOD,
  MARKETING_PERIODS,
  type MarketingOverview,
  type MarketingPeriod,
} from "@veolms/contracts";
import { ChartBarIcon as ChartBar } from "@phosphor-icons/react/ChartBar";
import { useState } from "react";
import { Link } from "react-router";

import { buttonClassName } from "../components/Button";
import { cn } from "../lib/utils";
import { formatCurrency } from "../orders/orderHelpers";
import { useMarketingOverview } from "../services/marketing";
import { ThemedSelect } from "../ThemedSelect";
import { surfaceClass } from "../workshops/workshopHelpers";
import {
  MARKETING_ANALYTICS_PATH,
  formatCount,
  leadsPathOf,
  type MarketingChannel,
} from "./marketingHelpers";
import { Bone } from "./MarketingSkeletons";

export const PERIOD_OPTIONS = MARKETING_PERIODS.map(
  (days) => [String(days), `Last ${days} days`] as const,
);

interface Figure {
  label: string;
  value: string;
  detail?: string;
  to?: string;
}

function figuresOf(
  overview: MarketingOverview | undefined,
  channel: MarketingChannel,
  days: MarketingPeriod,
): Figure[] {
  const count = (label: string, value: number | null | undefined): Figure => ({
    label,
    value: overview ? formatCount(value ?? 0) : "–",
    detail:
      overview && overview.sent > 0 && label !== "Sent"
        ? `${Math.round(((value ?? 0) / overview.sent) * 100)}%`
        : undefined,
  });
  return [
    count("Sent", overview?.sent),
    ...(channel === "whatsapp"
      ? [count("Delivered", overview?.delivered)]
      : []),
    count(channel === "whatsapp" ? "Read" : "Opened", overview?.opened),
    count("Clicked", overview?.clicked),
    channel === "whatsapp"
      ? count("Replied", overview?.replied)
      : count("Unsubscribed", overview?.stopped),
    {
      label: "Leads",
      value: overview ? formatCount(overview.leads) : "–",
      to: `${leadsPathOf(channel)}?days=${days}`,
    },
    {
      label: "Sales",
      value: overview
        ? formatCurrency(overview.sales.amount, overview.sales.currency)
        : "–",
      detail: overview?.sales.orders
        ? `${formatCount(overview.sales.orders)} ${overview.sales.orders === 1 ? "order" : "orders"}`
        : undefined,
    },
  ];
}

/** How a channel did lately: one row of numbers. */
export function MarketingOverviewCard({
  channel,
}: {
  channel: MarketingChannel;
}) {
  const [days, setDays] = useState<MarketingPeriod>(DEFAULT_MARKETING_PERIOD);
  const overview = useMarketingOverview(channel, days);
  const figures = figuresOf(overview.data, channel, days);
  return (
    <section
      aria-label="Results"
      className={cn(surfaceClass, "@container min-w-0 p-4 sm:px-7 sm:py-5")}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="m-0 mr-auto text-base font-bold tracking-tight text-(--text)">
          Results
        </h2>
        <Link
          to={`${MARKETING_ANALYTICS_PATH}?days=${days}`}
          className={buttonClassName({
            variant: "quiet",
            className: "h-9 px-3 text-[13px]",
          })}
        >
          <ChartBar size={16} aria-hidden="true" />
          <span className="max-sm:sr-only">Analytics</span>
        </Link>
        <div className="w-36 shrink-0">
          <ThemedSelect
            value={String(days)}
            onValueChange={(next) => setDays(Number(next) as MarketingPeriod)}
            options={PERIOD_OPTIONS}
            ariaLabel="Period"
            triggerClassName="h-9 w-full rounded-lg px-3 text-[13px]"
          />
        </div>
      </div>
      {overview.isError ? (
        <p role="alert" className="m-0 mt-3 text-[13px] text-(--muted)">
          The results couldn’t load.
        </p>
      ) : (
        <dl
          className={cn(
            "m-0 mt-4 grid grid-cols-3 gap-x-4 gap-y-4 transition-opacity",
            channel === "whatsapp" ? "@3xl:grid-cols-7" : "@3xl:grid-cols-6",
            overview.isPlaceholderData && "opacity-60",
          )}
        >
          {figures.map((figure) => (
            <div key={figure.label} className="min-w-0">
              <dt className="text-xs font-medium text-(--muted)">
                {figure.label}
              </dt>
              <dd className="m-0 mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-xl font-bold tracking-tight text-(--text)">
                {!overview.data ? (
                  <Bone className="my-1 h-5 w-12" />
                ) : figure.to ? (
                  <Link
                    to={figure.to}
                    className="rounded text-(--accent) no-underline hover:underline focus-visible:outline-2 focus-visible:outline-(--accent)"
                  >
                    {figure.value}
                  </Link>
                ) : (
                  <span className="break-all">{figure.value}</span>
                )}
                {figure.detail ? (
                  <span className="text-xs font-medium tracking-normal text-(--muted)">
                    {figure.detail}
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
