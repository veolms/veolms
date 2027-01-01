import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { DotsThreeIcon as Dots } from "@phosphor-icons/react/DotsThree";
import { MagnifyingGlassIcon as Search } from "@phosphor-icons/react/MagnifyingGlass";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useState, type ReactNode } from "react";

import { Button } from "../../components/Button";
import {
  FilterBar,
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../../components/FilterBar";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { ConfirmDeleteModal } from "../../ConfirmDeleteModal";
import { cn } from "../../lib/utils";
import { ThemedSelect } from "../../ThemedSelect";
import { surfaceClass } from "../../workshops/workshopHelpers";
import { formatWhen } from "../marketingHelpers";
import {
  EmptyState,
  LoadFailed,
  StatusChip,
  divideClass,
  type ChipTone,
} from "../marketingUi";
import { MoreRowsSkeleton, RowsSkeleton } from "../MarketingSkeletons";
import { SearchField } from "../SearchField";

/** A campaign in the list, whichever way it goes out. */
export interface CampaignItem {
  id: string;
  name: string;
  status: string;
  /** Under the name: the subject line, or the template. */
  detail: string;
  /** "Sent" and the like; empty before anything was sent. */
  stats: readonly (readonly [label: string, value: string])[];
  scheduledAt: string | null;
  startedAt: string | null;
  updatedAt: string;
}

function whenOf(campaign: CampaignItem): string {
  if (campaign.status === "scheduled" && campaign.scheduledAt) {
    return `Sends ${formatWhen(campaign.scheduledAt)}`;
  }
  return campaign.startedAt
    ? `Started ${formatWhen(campaign.startedAt)}`
    : `Edited ${formatWhen(campaign.updatedAt)}`;
}

/** One being sent has to be stopped before it can go. */
const canDelete = (status: string) =>
  ["draft", "sent", "cancelled"].includes(status);

function Row({
  campaign,
  statusWord,
  statusTone,
  onOpen,
  onDuplicate,
  onDelete,
}: {
  campaign: CampaignItem;
  statusWord: string;
  statusTone: ChipTone;
  onOpen: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="flex items-center gap-1 pr-2 sm:pr-4">
      <button
        type="button"
        onClick={onOpen}
        className="grid min-w-0 flex-1 cursor-pointer gap-2 border-none bg-transparent py-3.5 pr-1 pl-4 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) sm:pl-7 @2xl:grid-cols-[minmax(0,1fr)_auto] @2xl:items-center @2xl:gap-6"
      >
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 text-sm font-semibold break-words text-(--text) sm:text-[15px]">
              {campaign.name}
            </span>
            <StatusChip tone={statusTone}>{statusWord}</StatusChip>
          </span>
          <span className="mt-0.5 line-clamp-2 text-xs break-words text-(--muted)">
            {campaign.detail}
          </span>
          <span className="mt-1 block text-xs text-(--muted)">
            {whenOf(campaign)}
          </span>
        </span>
        {campaign.stats.length ? (
          <span className="flex gap-6 @2xl:text-right">
            {campaign.stats.map(([label, value]) => (
              <span key={label} className="@2xl:min-w-14">
                <span className="block text-[11px] text-(--muted)">
                  {label}
                </span>
                <span className="block text-sm font-semibold text-(--text)">
                  {value}
                </span>
              </span>
            ))}
          </span>
        ) : null}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Actions for ${campaign.name}`}
          className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          <Dots size={20} weight="bold" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem dismissBeforeClick onClick={onDuplicate}>
            <Copy />
            Duplicate
          </DropdownMenuItem>
          {canDelete(campaign.status) ? (
            <DropdownMenuItem
              dismissBeforeClick
              onClick={onDelete}
              className="text-rose-500 data-highlighted:text-rose-500"
            >
              <Trash />
              Delete
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** A channel's campaigns: search, status, and what can be done with each. */
export function CampaignList<Status extends string>({
  campaigns,
  query,
  statuses,
  words,
  tones,
  search,
  status,
  onFilter,
  empty,
  onOpen,
  onDuplicate,
  onDelete,
}: {
  campaigns: readonly CampaignItem[];
  query: {
    isPending: boolean;
    isError: boolean;
    refetch: () => unknown;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => unknown;
  };
  statuses: readonly Status[];
  words: Record<Status, string>;
  tones: Record<Status, ChipTone>;
  search: string;
  status: string;
  onFilter: (changes: { q?: string; status?: string }) => void;
  /** Before the first campaign. */
  empty: ReactNode;
  onOpen: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (campaign: CampaignItem) => void;
}) {
  const [deleting, setDeleting] = useState<CampaignItem | null>(null);
  const filtered = Boolean(search || status);
  const nothingYet =
    !query.isPending && !query.isError && !campaigns.length && !filtered;
  return (
    <section
      aria-label="Campaigns"
      className={cn(surfaceClass, "@container min-w-0")}
    >
      {nothingYet ? null : (
        <FilterBar className="flex-row! gap-2 px-4 py-3 sm:px-7">
          <SearchField
            label="Search campaigns"
            value={search}
            onSearch={(q) => onFilter({ q })}
          />
          <div className={cn(filterControlClasses, "w-36 shrink-0 sm:w-44")}>
            <ThemedSelect
              value={status}
              onValueChange={(next) => onFilter({ status: next })}
              options={[
                ["", "All statuses"],
                ...statuses.map((value) => [value, words[value]] as const),
              ]}
              ariaLabel="Status"
              triggerClassName={`${filterSelectTriggerClasses} w-full`}
            />
          </div>
        </FilterBar>
      )}
      {query.isPending ? (
        <RowsSkeleton label="Loading campaigns" lines={3} />
      ) : query.isError ? (
        <LoadFailed
          text="The campaigns couldn’t load."
          onRetry={() => void query.refetch()}
        />
      ) : nothingYet ? (
        empty
      ) : campaigns.length === 0 ? (
        <EmptyState
          icon={Search}
          title="Nothing matches"
          text="Try other words or another status."
        >
          <Button
            variant="quiet"
            onClick={() => onFilter({ q: "", status: "" })}
          >
            Clear filters
          </Button>
        </EmptyState>
      ) : (
        <>
          <ul className={`m-0 list-none p-0 ${divideClass}`}>
            {campaigns.map((campaign) => (
              <Row
                key={campaign.id}
                campaign={campaign}
                statusWord={words[campaign.status as Status]}
                statusTone={tones[campaign.status as Status]}
                onOpen={() => onOpen(campaign.id)}
                onDuplicate={() => onDuplicate(campaign.id)}
                onDelete={() => setDeleting(campaign)}
              />
            ))}
          </ul>
          <InfiniteListEnd
            hasNextPage={query.hasNextPage}
            isFetchingNextPage={query.isFetchingNextPage}
            fetchNextPage={query.fetchNextPage}
            label="campaigns"
            loading={
              <MoreRowsSkeleton label="Loading more campaigns" lines={3} />
            }
          />
        </>
      )}
      <ConfirmDeleteModal
        isOpen={deleting !== null}
        title="Delete this campaign?"
        message="Its draft or results are removed from this list."
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (target) onDelete(target);
        }}
      />
    </section>
  );
}
