import {
  DEFAULT_MARKETING_PERIOD,
  MARKETING_PERIODS,
  type MarketingLead,
  type MarketingPeriod,
} from "@veolms/contracts";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { UserFocusIcon as UserFocus } from "@phosphor-icons/react/UserFocus";
import { Link } from "react-router";

import { Button } from "../components/Button";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import {
  FilterBar,
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../components/FilterBar";
import { cn } from "../lib/utils";
import type { NavigateTo } from "../routing/navigation";
import { useMarketingLeads } from "../services/marketing";
import { ThemedSelect } from "../ThemedSelect";
import { surfaceClass } from "../workshops/workshopHelpers";
import { PERIOD_OPTIONS } from "./MarketingOverviewCard";
import { MoreRowsSkeleton, RowsSkeleton } from "./MarketingSkeletons";
import { MarketingToolbar } from "./MarketingToolbar";
import {
  campaignPathOf,
  formatWhen,
  newCampaignPath,
  type MarketingChannel,
} from "./marketingHelpers";
import { EmptyState, LoadFailed, StatusChip, divideClass } from "./marketingUi";
import { SearchField } from "./SearchField";
import { useAddressFilters } from "../components/useAddressFilters";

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

const FILTER_KEYS = ["q", "days"] as const;

const periodFrom = (value: string): MarketingPeriod =>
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
  const [values, setValues] = useAddressFilters(FILTER_KEYS);
  const days = periodFrom(values.days);
  const list = useMarketingLeads(channel, days, values.q);
  const leads = list.data?.pages.flatMap((page) => page.leads) ?? [];
  return (
    <>
      <MarketingToolbar
        channel={channel}
        section="leads"
        onNavigatePage={onNavigatePage}
      >
        <Button
          // It goes to all of them, not only those searched for.
          disabled={leads.length === 0}
          onClick={() =>
            onNavigatePage?.(newCampaignPath({ channel, leads: days }))
          }
        >
          <Send size={16} weight="bold" />
          Follow up
        </Button>
      </MarketingToolbar>
      <section
        aria-label="Leads"
        className={cn(surfaceClass, "@container min-w-0")}
      >
        <FilterBar className="flex-row! gap-2 px-4 py-3 sm:px-7">
          <SearchField
            label="Search leads"
            value={values.q}
            onSearch={(q) => setValues({ q })}
          />
          <div className={cn(filterControlClasses, "w-36 shrink-0 sm:w-44")}>
            <ThemedSelect
              value={String(days)}
              onValueChange={(next) => setValues({ days: next })}
              options={PERIOD_OPTIONS}
              ariaLabel="Period"
              triggerClassName={`${filterSelectTriggerClasses} w-full`}
            />
          </div>
        </FilterBar>
        {list.isPending ? (
          <RowsSkeleton label="Loading leads" />
        ) : list.isError ? (
          <LoadFailed
            text="The leads couldn’t load."
            onRetry={() => void list.refetch()}
          />
        ) : leads.length === 0 ? (
          <EmptyState
            icon={UserFocus}
            title={values.q ? "Nothing matches" : "No leads yet"}
            text={
              values.q
                ? "Try other words or a longer period."
                : channel === "whatsapp"
                  ? "People who click or reply and haven’t bought since."
                  : "People who click and haven’t bought since."
            }
          />
        ) : (
          <>
            <ul className={`m-0 list-none p-0 ${divideClass}`}>
              {leads.map((lead) => (
                <LeadRow key={lead.id} lead={lead} channel={channel} />
              ))}
            </ul>
            <InfiniteListEnd
              hasNextPage={list.hasNextPage}
              isFetchingNextPage={list.isFetchingNextPage}
              fetchNextPage={list.fetchNextPage}
              label="leads"
              loading={<MoreRowsSkeleton label="Loading more leads" />}
            />
          </>
        )}
      </section>
    </>
  );
}
