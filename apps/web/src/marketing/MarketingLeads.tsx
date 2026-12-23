import {
  DEFAULT_MARKETING_PERIOD,
  MARKETING_PERIODS,
  type MarketingLead,
  type MarketingPeriod,
} from "@veolms/contracts";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { UserFocusIcon as UserFocus } from "@phosphor-icons/react/UserFocus";
import { Link, useSearchParams } from "react-router";

import { Button } from "../components/Button";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { cn } from "../lib/utils";
import type { NavigateTo } from "../routing/navigation";
import { useMarketingLeads } from "../services/marketing";
import { ThemedSelect } from "../ThemedSelect";
import { surfaceClass } from "../workshops/workshopHelpers";
import { PERIOD_OPTIONS } from "./MarketingOverviewCard";
import { MarketingToolbar } from "./MarketingToolbar";
import {
  campaignPathOf,
  followUpPathOf,
  formatWhen,
  type MarketingChannel,
} from "./marketingHelpers";
import {
  CardHeader,
  EmptyState,
  LoadFailed,
  StatusChip,
  divideClass,
} from "./marketingUi";

const linkClass =
  "rounded text-inherit no-underline hover:text-(--accent) hover:underline focus-visible:outline-2 focus-visible:outline-(--accent)";

function LeadRow({
  lead,
  channel,
}: {
  lead: MarketingLead;
  channel: MarketingChannel;
}) {
  return (
    <li className="grid gap-x-6 gap-y-1.5 px-4 py-3.5 sm:px-7 @2xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_18rem] @2xl:items-center">
      <div className="min-w-0">
        <p className="m-0 text-sm font-semibold break-words text-(--text)">
          {lead.username ? (
            <Link
              to={`/students/${encodeURIComponent(lead.username)}`}
              className={linkClass}
            >
              {lead.name}
            </Link>
          ) : (
            lead.name
          )}
        </p>
        <p className="m-0 text-xs break-all text-(--muted)">{lead.contact}</p>
      </div>
      <p className="m-0 min-w-0 truncate text-[13px] text-(--muted)">
        <Link
          to={campaignPathOf(channel, lead.campaignId)}
          className={linkClass}
        >
          {lead.campaignName || "Untitled"}
        </Link>
      </p>
      <div className="flex flex-wrap items-center gap-1.5 @2xl:justify-end">
        {lead.replied ? <StatusChip tone="green">Replied</StatusChip> : null}
        {lead.tapped ? <StatusChip tone="accent">Clicked</StatusChip> : null}
        <span className="text-xs text-(--muted) @2xl:w-32 @2xl:text-right">
          {formatWhen(lead.at)}
        </span>
      </div>
    </li>
  );
}

const periodFrom = (value: string | null): MarketingPeriod =>
  MARKETING_PERIODS.find((days) => String(days) === value) ??
  DEFAULT_MARKETING_PERIOD;

/** People who clicked or replied and have not bought since. */
export function MarketingLeads({
  channel,
  onNavigatePage,
}: {
  channel: MarketingChannel;
  onNavigatePage?: NavigateTo;
}) {
  const [params, setParams] = useSearchParams();
  const days = periodFrom(params.get("days"));
  const list = useMarketingLeads(channel, days);
  const leads = list.data?.pages.flatMap((page) => page.leads) ?? [];
  return (
    <>
      <MarketingToolbar
        channel={channel}
        section="leads"
        onNavigatePage={onNavigatePage}
      >
        <Button
          disabled={leads.length === 0}
          onClick={() => onNavigatePage?.(followUpPathOf(channel, days))}
        >
          <Send size={16} weight="bold" />
          Follow up
        </Button>
      </MarketingToolbar>
      <section
        aria-label="Leads"
        className={cn(surfaceClass, "@container min-w-0")}
      >
        <CardHeader
          title="Leads"
          description={
            channel === "whatsapp"
              ? "Clicked or replied, and haven’t bought since."
              : "Clicked, and haven’t bought since."
          }
        >
          <ThemedSelect
            value={String(days)}
            onValueChange={(next) =>
              setParams({ days: next }, { replace: true })
            }
            options={PERIOD_OPTIONS}
            ariaLabel="Period"
            triggerClassName="h-9 w-36 rounded-lg px-3 text-[13px]"
          />
        </CardHeader>
        {list.isPending ? (
          <CenteredLoadingSpinner
            label="Loading leads"
            className="min-h-40 py-16"
          />
        ) : list.isError ? (
          <LoadFailed
            text="The leads couldn’t load."
            onRetry={() => void list.refetch()}
          />
        ) : leads.length === 0 ? (
          <EmptyState
            icon={UserFocus}
            title="No leads yet"
            text="People who show interest in a campaign appear here."
          />
        ) : (
          <>
            <ul className={`m-0 list-none p-0 ${divideClass}`}>
              {leads.map((lead) => (
                <LeadRow key={lead.userId} lead={lead} channel={channel} />
              ))}
            </ul>
            <InfiniteListEnd
              hasNextPage={list.hasNextPage}
              isFetchingNextPage={list.isFetchingNextPage}
              fetchNextPage={list.fetchNextPage}
              label="leads"
            />
          </>
        )}
      </section>
    </>
  );
}
