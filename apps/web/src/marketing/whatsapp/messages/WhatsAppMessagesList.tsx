import {
  WHATSAPP_CAMPAIGN_STATUSES,
  type WhatsAppCampaign,
  type WhatsAppCampaignStatus,
} from "@veolms/contracts";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { DotsThreeIcon as Dots } from "@phosphor-icons/react/DotsThree";
import { MagnifyingGlassIcon as Search } from "@phosphor-icons/react/MagnifyingGlass";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { WhatsappLogoIcon as WhatsApp } from "@phosphor-icons/react/WhatsappLogo";
import { useEffect, useState } from "react";

import { Button } from "../../../components/Button";
import {
  FilterBar,
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../../../components/FilterBar";
import { InfiniteListEnd } from "../../../components/InfiniteListEnd";
import { CenteredLoadingSpinner } from "../../../components/LoadingSpinner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { ConfirmDeleteModal } from "../../../ConfirmDeleteModal";
import { useDebounce } from "../../../hooks/useDebounce";
import { getApiError } from "../../../lib/api-error";
import { cn } from "../../../lib/utils";
import {
  useCreateWhatsAppCampaign,
  useDeleteWhatsAppCampaign,
  useDuplicateWhatsAppCampaign,
  useWhatsAppCampaigns,
  useWhatsAppStatus,
} from "../../../services/whatsapp-marketing";
import { ThemedSelect } from "../../../ThemedSelect";
import { surfaceClass } from "../../../workshops/workshopHelpers";
import { useAddressFilters } from "../useAddressFilters";
import {
  CAMPAIGN_STATUS_TONES,
  CAMPAIGN_STATUS_WORDS,
  formatCount,
  formatWhen,
  whatsAppMessagePath,
} from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import {
  EmptyState,
  LoadFailed,
  NoticeBanner,
  StatusChip,
  divideClass,
} from "../../marketingUi";
import { MarketingOverviewCard } from "../../MarketingOverviewCard";
import { MarketingToolbar } from "../../MarketingToolbar";
import { useFollowUp } from "../../useFollowUp";
import { TemplatePickerDialog } from "./TemplatePickerDialog";
import { WhatsAppEasyStart } from "./WhatsAppEasyStart";

function whenOf(message: WhatsAppCampaign): string {
  if (message.status === "scheduled" && message.scheduledAt) {
    return `Sends ${formatWhen(message.scheduledAt)}`;
  }
  return message.startedAt
    ? `Started ${formatWhen(message.startedAt)}`
    : `Edited ${formatWhen(message.updatedAt)}`;
}

function MessageRow({
  message,
  onOpen,
  onDuplicate,
  onDelete,
}: {
  message: WhatsAppCampaign;
  onOpen: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const stats = [
    ["Sent", message.counts.sent],
    ["Delivered", message.counts.delivered],
    ["Read", message.counts.read],
    ["Clicked", message.counts.clicked],
  ] as const;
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
              {message.name}
            </span>
            <StatusChip tone={CAMPAIGN_STATUS_TONES[message.status]}>
              {CAMPAIGN_STATUS_WORDS[message.status]}
            </StatusChip>
          </span>
          <span className="mt-0.5 block text-xs break-all text-(--muted)">
            {message.templateName}
          </span>
          <span className="mt-1 block text-xs text-(--muted)">
            {whenOf(message)}
          </span>
        </span>
        {message.startedAt ? (
          <span className="grid grid-cols-4 gap-5 @2xl:text-right">
            {stats.map(([label, value]) => (
              <span key={label}>
                <span className="block text-[11px] text-(--muted)">
                  {label}
                </span>
                <span className="block text-sm font-semibold text-(--text)">
                  {formatCount(value)}
                </span>
              </span>
            ))}
          </span>
        ) : null}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Actions for ${message.name}`}
          className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          <Dots size={20} weight="bold" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem dismissBeforeClick onClick={onDuplicate}>
            <Copy />
            Duplicate
          </DropdownMenuItem>
          {["draft", "sent", "cancelled"].includes(message.status) ? (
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

const FILTER_KEYS = ["q", "status"] as const;

/** WhatsApp's first part: how it is going, and every campaign. */
export function WhatsAppMessagesList({
  onNavigatePage,
  setNotice,
}: WhatsAppScreenProps) {
  const [values, setValues] = useAddressFilters(FILTER_KEYS);
  const [search, setSearch] = useState(values.q);
  const debounced = useDebounce(search, 300);
  const status = useWhatsAppStatus();
  const list = useWhatsAppCampaigns({
    search: values.q.trim() || undefined,
    status: (values.status || undefined) as WhatsAppCampaignStatus | undefined,
  });
  const create = useCreateWhatsAppCampaign();
  const duplicate = useDuplicateWhatsAppCampaign();
  const remove = useDeleteWhatsAppCampaign();
  const [asking, setAsking] = useState(false);
  const followUp = useFollowUp();
  const picking = asking || followUp.days !== null;
  const stopPicking = () => {
    setAsking(false);
    followUp.clear();
  };
  const [deleting, setDeleting] = useState<WhatsAppCampaign | null>(null);

  useEffect(() => {
    if (debounced !== values.q) setValues({ q: debounced });
    // Only typing moves the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const messages = list.data?.pages.flatMap((page) => page.campaigns) ?? [];
  const filtered = Boolean(values.q || values.status);
  const notify = (error: unknown) => setNotice?.(getApiError(error).message);
  const open = (id: string) => onNavigatePage?.(whatsAppMessagePath(id));

  const nothingYet = list.isSuccess && !messages.length && !filtered;

  return (
    <>
      <MarketingToolbar
        channel="whatsapp"
        section="campaigns"
        onNavigatePage={onNavigatePage}
      >
        <Button onClick={() => setAsking(true)}>
          <Plus size={16} weight="bold" />
          New campaign
        </Button>
      </MarketingToolbar>
      {status.data && !status.data.sendingEnabled ? (
        <NoticeBanner>
          Sending is switched off. You can still write drafts.
        </NoticeBanner>
      ) : null}
      {list.isSuccess && !nothingYet ? (
        <MarketingOverviewCard channel="whatsapp" />
      ) : null}
      <section
        aria-label="Campaigns"
        className={cn(surfaceClass, "@container min-w-0")}
      >
        {nothingYet ? null : (
          <FilterBar className="flex-row! gap-2 px-4 py-3 sm:px-7">
            <label className={cn(filterControlClasses, "min-w-0 flex-1 gap-2")}>
              <Search size={16} aria-hidden="true" className="text-(--muted)" />
              <input
                type="search"
                value={search}
                maxLength={100}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search campaigns"
                aria-label="Search campaigns"
                className="w-full min-w-0 border-none bg-transparent text-sm text-(--text) outline-none placeholder:text-(--muted)"
              />
            </label>
            <div className={cn(filterControlClasses, "w-32 shrink-0 sm:w-44")}>
              <ThemedSelect
                value={values.status}
                onValueChange={(next) => setValues({ status: next })}
                options={[
                  ["", "All statuses"],
                  ...WHATSAPP_CAMPAIGN_STATUSES.map(
                    (value) => [value, CAMPAIGN_STATUS_WORDS[value]] as const,
                  ),
                ]}
                ariaLabel="Status"
                triggerClassName={`${filterSelectTriggerClasses} w-full`}
              />
            </div>
          </FilterBar>
        )}

        {list.isPending ? (
          <CenteredLoadingSpinner
            label="Loading campaigns"
            className="min-h-40 py-16"
          />
        ) : list.isError ? (
          <LoadFailed
            text="The campaigns couldn’t load."
            onRetry={() => void list.refetch()}
          />
        ) : messages.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={WhatsApp}
              title="Nothing matches"
              text="Try other words or another status."
            >
              <Button
                variant="quiet"
                onClick={() => {
                  setSearch("");
                  setValues({ q: "", status: "" });
                }}
              >
                Clear filters
              </Button>
            </EmptyState>
          ) : (
            <WhatsAppEasyStart
              onStart={() => setAsking(true)}
              onNavigatePage={onNavigatePage}
            />
          )
        ) : (
          <>
            <ul className={`m-0 list-none p-0 ${divideClass}`}>
              {messages.map((message) => (
                <MessageRow
                  key={message.id}
                  message={message}
                  onOpen={() => open(message.id)}
                  onDuplicate={() =>
                    duplicate.mutate(message.id, {
                      onSuccess: (copy) => open(copy.id),
                      onError: notify,
                    })
                  }
                  onDelete={() => setDeleting(message)}
                />
              ))}
            </ul>
            <InfiniteListEnd
              hasNextPage={list.hasNextPage}
              isFetchingNextPage={list.isFetchingNextPage}
              fetchNextPage={list.fetchNextPage}
              label="campaigns"
            />
          </>
        )}

        {picking ? (
          <TemplatePickerDialog
            confirmLabel="Continue"
            isPending={create.isPending}
            onNavigatePage={onNavigatePage}
            onClose={stopPicking}
            onPick={(template) =>
              create.mutate(
                {
                  name: template.name.replaceAll("_", " ").slice(0, 120),
                  templateId: template.id,
                  variables: { values: {} },
                  audience: {
                    segment:
                      followUp.days === null
                        ? { type: "all" }
                        : { type: "leads", days: followUp.days },
                    excludeCourseIds: [],
                  },
                },
                {
                  onSuccess: (message) => {
                    stopPicking();
                    window.setTimeout(() => open(message.id), 50);
                  },
                  onError: notify,
                },
              )
            }
          />
        ) : null}
        <ConfirmDeleteModal
          isOpen={deleting !== null}
          title="Delete this campaign?"
          message="Its draft or results are removed from this list."
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const target = deleting;
            setDeleting(null);
            if (!target) return;
            remove.mutate(target.id, {
              onSuccess: () => setNotice?.(`Deleted “${target.name}”.`),
              onError: notify,
            });
          }}
        />
      </section>
    </>
  );
}
