import { DataTable, type DataTableColumn } from "@veolms/analytics-ui";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import type {
  MarketingPeriod,
  MarketingSources,
  SourceResults,
  VisitChannel,
} from "@veolms/contracts";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "../../components/Button";
import type { ApiError } from "../../lib/api-error";
import { cn } from "../../lib/utils";
import { formatCurrency } from "../../orders/orderHelpers";
import type { NavigateTo } from "../../routing/navigation";
import { useCapabilities } from "../../services/authorization";
import { surfaceClass } from "../../workshops/workshopHelpers";
import { percentOf } from "../campaign/ResultsCard";
import { MARKETING_LINKS_PATH, formatCount } from "../marketingHelpers";
import { SourcesSkeleton } from "../MarketingSkeletons";
import {
  CardHeader,
  EmptyState,
  LoadFailed,
  dividerClass,
} from "../marketingUi";
import { InfoHint } from "../whatsapp/editor/InfoHint";
import { CHANNEL_LOOKS } from "./channels";

/** A share of fewer visitors than this says too little as a percentage. */
const SHARE_FROM_VISITORS = 30;

type ChannelRow = MarketingSources["channels"][number];
type LinkRow = MarketingSources["links"][number];
type TemplateRow = MarketingSources["templates"][number];

const nameClass = "font-semibold break-words text-(--text)";
const linkClass = `${nameClass} rounded no-underline hover:text-(--accent) focus-visible:outline-2 focus-visible:outline-(--accent)`;

/**
 * "3 · 7%" of the visitors beside it, or "3 of 41 · 7%" on a phone, which has
 * no visitors column. Only the count where the visitors don't cover the orders.
 */
function ordersOf({ visitors, sales, freeOrders }: SourceResults) {
  const { orders } = sales;
  const covered = visitors > 0 && orders <= visitors;
  return (
    <>
      <span className="font-semibold text-(--text)">{formatCount(orders)}</span>
      {covered && (
        <span className="sm:hidden"> of {formatCount(visitors)}</span>
      )}
      {covered &&
        visitors >= SHARE_FROM_VISITORS &&
        ` · ${percentOf(orders, visitors)}`}
      {freeOrders > 0 && (
        <span className="block text-xs">+{formatCount(freeOrders)} free</span>
      )}
    </>
  );
}

/** Visitors, orders and sales, the same in all three tables. */
function resultColumns<Row extends SourceResults>(
  /** The largest sales of the rows, to draw each row's share as a bar. */
  mostSales?: number,
): DataTableColumn<Row>[] {
  return [
    {
      key: "visitors",
      header: "Visitors",
      numeric: true,
      hideOnPhone: true,
      render: (row) => formatCount(row.visitors),
    },
    { key: "orders", header: "Orders", numeric: true, render: ordersOf },
    {
      key: "sales",
      header: "Sales",
      numeric: true,
      render: ({ sales }) => (
        <>
          <span className="font-semibold text-(--text)">
            {formatCurrency(sales.amount, sales.currency)}
          </span>
          {mostSales ? (
            <span
              aria-hidden="true"
              className="mt-1 ml-auto block h-1 w-16 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_8%,transparent)] sm:w-32"
            >
              <span
                className="block h-full rounded-full bg-(--accent)"
                style={{ width: `${(sales.amount / mostSales) * 100}%` }}
              />
            </span>
          ) : null}
        </>
      ),
    },
  ];
}

/** "WhatsApp brought the most sales in the last 30 days." */
function summary(channels: readonly ChannelRow[], days: MarketingPeriod) {
  const when = `in the last ${days} days`;
  const named = channels.filter(({ channel }) => channel !== "direct");
  const best = (of: (row: ChannelRow) => number) =>
    named.filter((row) => of(row) > 0).sort((a, b) => of(b) - of(a))[0];
  const seller = best((row) => row.sales.amount);
  if (seller) {
    return `${CHANNEL_LOOKS[seller.channel].label} brought the most sales ${when}.`;
  }
  // Sales add up rupees only: orders in another currency have no amount.
  const ordered = best((row) => row.sales.orders);
  if (ordered) {
    return `${CHANNEL_LOOKS[ordered.channel].label} brought the most orders ${when}.`;
  }
  const busiest = best((row) => row.visitors);
  return busiest
    ? `No sales from a link or channel ${when}. ${CHANNEL_LOOKS[busiest.channel].label} brought the most visitors.`
    : `No visitors from a link or channel ${when}.`;
}

function ChannelTable({
  channels,
  chosen,
  onChannel,
}: {
  channels: readonly ChannelRow[];
  chosen: VisitChannel | undefined;
  onChannel: (channel: string) => void;
}) {
  // Direct or unknown is what is left over, so it always comes last.
  const rows = [...channels].sort(
    (a, b) => Number(a.channel === "direct") - Number(b.channel === "direct"),
  );
  const columns: DataTableColumn<ChannelRow>[] = [
    {
      key: "channel",
      header: "Channel",
      render: ({ channel }) => {
        const { label, Icon } = CHANNEL_LOOKS[channel];
        const words = (
          <>
            <Icon size={18} className="shrink-0 text-(--muted)" />
            {label}
          </>
        );
        if (channel === "direct") {
          return (
            <span className={`flex items-center gap-2 ${nameClass}`}>
              {words}
              <InfoHint
                about={label}
                text="They typed the address, used a bookmark, or we couldn’t tell where they came from."
              />
            </span>
          );
        }
        // It has no links or templates of its own, so only the others press.
        return (
          <button
            type="button"
            aria-pressed={chosen === channel}
            onClick={() => onChannel(chosen === channel ? "" : channel)}
            className="-mx-2 flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border-none bg-transparent px-2 text-left font-semibold! text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) aria-pressed:bg-(--accent)/12 aria-pressed:text-(--accent)"
          >
            {words}
          </button>
        );
      },
    },
    ...resultColumns<ChannelRow>(
      Math.max(0, ...rows.map((row) => row.sales.amount)),
    ),
  ];
  return (
    <DataTable rows={rows} columns={columns} rowKey={(row) => row.channel} />
  );
}

function Tables({
  data,
  days,
  channel,
  onChannel,
}: {
  data: MarketingSources;
  days: MarketingPeriod;
  channel: string;
  onChannel: (channel: string) => void;
}) {
  const { can } = useCapabilities();
  const chosen = data.channels.find((row) => row.channel === channel)?.channel;
  // A link with no channel of its own can be counted under any of them.
  const links = data.links.filter(
    (row) => !chosen || !row.channel || row.channel === chosen,
  );
  const templates = !chosen || chosen === "whatsapp" ? data.templates : [];
  const linkColumns: DataTableColumn<LinkRow>[] = [
    {
      key: "name",
      header: "Link",
      render: (row) => (
        <div className="min-w-0">
          {can("link.manage") ? (
            <Link
              to={`${MARKETING_LINKS_PATH}?link=${row.id}`}
              className={linkClass}
            >
              {row.name ?? row.path}
            </Link>
          ) : (
            <span className={nameClass}>{row.name ?? row.path}</span>
          )}
          <p className="m-0 text-xs break-all text-(--muted)">
            {[row.channel && CHANNEL_LOOKS[row.channel].label, row.path]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      ),
    },
    ...resultColumns<LinkRow>(),
  ];
  const templateColumns: DataTableColumn<TemplateRow>[] = [
    {
      key: "name",
      header: "Template",
      render: (row) => (
        <div className="min-w-0">
          <span className={nameClass}>{row.name}</span>
          <p className="m-0 text-xs text-(--muted)">{row.language}</p>
        </div>
      ),
    },
    ...resultColumns<TemplateRow>(),
  ];
  const body = "px-4 py-2 sm:px-7 sm:pb-4";
  return (
    <>
      <section
        aria-label="Where buyers come from"
        className={cn(surfaceClass, "min-w-0")}
      >
        <CardHeader
          title="Where buyers come from"
          description={summary(data.channels, days)}
        />
        <div className={body}>
          <ChannelTable
            channels={data.channels}
            chosen={chosen}
            onChannel={onChannel}
          />
        </div>
        <div
          className={cn(
            "border-t px-4 py-3 text-xs leading-5 text-(--muted) sm:px-7",
            dividerClass,
          )}
        >
          <p className="m-0">
            An order counts for the last link or channel the buyer came from in
            the 30 days before it. Typing the address doesn’t change that.
          </p>
          {data.since && (
            <p className="m-0">
              Counting since{" "}
              {new Date(data.since).toLocaleDateString("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
              .
            </p>
          )}
        </div>
      </section>
      <section aria-label="Links" className={cn(surfaceClass, "min-w-0")}>
        <CardHeader title="Links" />
        <div className={body}>
          <DataTable
            rows={links}
            columns={linkColumns}
            rowKey={(row) => row.id}
            emptyTitle="No link visits"
            emptyMessage={
              chosen
                ? `No link for ${CHANNEL_LOOKS[chosen].label} was opened in this period.`
                : "No link was opened in this period."
            }
          />
        </div>
      </section>
      {templates.length > 0 && (
        <section
          aria-label="WhatsApp templates"
          className={cn(surfaceClass, "min-w-0")}
        >
          <CardHeader title="WhatsApp templates" />
          <div className={body}>
            <DataTable
              rows={templates}
              columns={templateColumns}
              rowKey={(row) => row.id}
            />
          </div>
        </section>
      )}
    </>
  );
}

/**
 * Where visitors and orders come from (docs/campaign-tracking.md), by channel,
 * link and WhatsApp template. It shows whether or not a campaign was sent.
 */
export function BuyerSources({
  query,
  days,
  channel,
  onChannel,
  onNavigatePage,
}: {
  query: UseQueryResult<MarketingSources, ApiError>;
  days: MarketingPeriod;
  /** The channel the two tables are narrowed to, from the address. */
  channel: string;
  onChannel: (channel: string) => void;
  onNavigatePage?: NavigateTo;
}) {
  const { can } = useCapabilities();
  const { data } = query;
  if (!data) {
    return query.isError ? (
      <section className={surfaceClass}>
        <LoadFailed
          text="Where buyers come from couldn’t load."
          onRetry={() => void query.refetch()}
        />
      </section>
    ) : (
      <SourcesSkeleton />
    );
  }
  if (!data.since || data.channels.length === 0) {
    return (
      <section aria-label="Where buyers come from" className={surfaceClass}>
        <EmptyState
          icon={LinkSimple}
          title="Where buyers come from"
          text={
            data.since
              ? "No visits in this period."
              : "No visits counted yet. Create a link to see who buys from it."
          }
        >
          {!data.since && can("link.manage") && (
            <Button
              onClick={() =>
                onNavigatePage?.(`${MARKETING_LINKS_PATH}?link=new`)
              }
            >
              New link
            </Button>
          )}
        </EmptyState>
      </section>
    );
  }
  return (
    <div
      className={cn(
        "grid min-w-0 gap-5 transition-opacity",
        query.isPlaceholderData && "opacity-60",
      )}
    >
      <Tables data={data} days={days} channel={channel} onChannel={onChannel} />
    </div>
  );
}
