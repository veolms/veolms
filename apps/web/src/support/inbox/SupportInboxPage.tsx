import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { LifebuoyIcon as Lifebuoy } from "@phosphor-icons/react/Lifebuoy";
import { ShieldWarningIcon as ShieldWarning } from "@phosphor-icons/react/ShieldWarning";
import { SmileyIcon as Smiley } from "@phosphor-icons/react/Smiley";
import { TrayIcon as Tray } from "@phosphor-icons/react/Tray";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import type {
  SupportAdminTicketSummary,
  SupportTicketKind,
} from "@veolms/contracts/support";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { ElevatedCard } from "../../components/ElevatedCard";
import { filterTriggerClasses } from "../../components/FilterDropdown";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { PageHeading } from "../../components/PageHeading";
import { useCapabilities } from "../../services/authorization";
import {
  useChangeSupportRow,
  useStaffSupportStats,
  useStaffSupportTickets,
  useSupportTeam,
} from "../../services/support";
import { useVeoAgentInfo } from "../../services/veo-agent";
import { useItemNavigate } from "../../navigation/useItemNavigate";
import { getNavigationIconColor } from "../../shell/navigation";
import { fullId, shortId } from "../../components/addressIds";
import { useReturnAddress } from "../../routing/sectionReturn";
import { SearchField } from "../../team/TeamBits";
import {
  useNarrowSupportList,
  supportInboxPageClasses,
} from "../supportLayout";
import { FeedbackSummary } from "./FeedbackSummary";
import { VeoConversationsPage } from "../veo/VeoConversationsPage";
import { ListNotice, type ListNoticeMessage } from "./ListNotice";
import { StaffTicketPanel } from "./StaffTicketPanel";
import { SupportFiltersBar } from "./SupportFiltersBar";
import { TicketRow, type RowChange } from "./TicketRow";
import { defaultFilters, useSupportFilters } from "./useSupportFilters";
import { useTicketFieldOptions } from "./useTicketFieldOptions";

const PAGES = {
  problem: {
    title: "Support",
    description: "Problems reported by learners.",
    icon: Lifebuoy,
    search: "Search reports",
    list: "Reports",
    noun: "reports",
  },
  feedback: {
    title: "Feedback",
    description: "What learners think of ProCodrr.",
    icon: Smiley,
    search: "Search feedback",
    list: "Feedback",
    noun: "feedback",
  },
} as const;

/** /support-inbox: what learners reported. /support-inbox/feedback: what they think. */
export function SupportInboxPage() {
  const capabilities = useCapabilities();
  const { inboxTab } = useParams();
  const kind: SupportTicketKind =
    inboxTab === "feedback" ? "feedback" : "problem";
  if (capabilities.isLoading) return <InboxSkeleton kind={kind} />;
  if (inboxTab === "veo") {
    return capabilities.can("support.manage") ||
      capabilities.can("platform.settings.update") ? (
      <VeoConversationsPage />
    ) : (
      <AccessDenied />
    );
  }
  if (!capabilities.can("support.read")) return <AccessDenied />;
  return (
    // Two pages: each starts with its own filters.
    <SupportInbox
      key={kind}
      kind={kind}
      canManage={capabilities.can("support.manage")}
    />
  );
}

function InboxHeading({
  kind,
  narrow = false,
}: {
  kind: SupportTicketKind;
  narrow?: boolean;
}) {
  const page = PAGES[kind];
  return (
    <PageHeading
      id="support-inbox-title"
      title={page.title}
      description={narrow ? undefined : page.description}
      icon={
        <page.icon
          size={33}
          weight="fill"
          aria-hidden="true"
          className="mr-0.5 shrink-0"
          style={{ color: getNavigationIconColor(page.title) }}
        />
      }
    />
  );
}

function SupportInbox({
  kind,
  canManage,
}: {
  kind: SupportTicketKind;
  canManage: boolean;
}) {
  const page = PAGES[kind];
  const { narrow, pageProps } = useNarrowSupportList();
  const [params] = useSearchParams();
  const navigateItem = useItemNavigate();
  const named = params.get("ticket");
  const selectedId = named && fullId(named);
  useReturnAddress({ ticket: named });
  const stats = useStaffSupportStats(kind === "feedback");
  const team = useSupportTeam(canManage);
  const members = team.data?.members;
  const options = useTicketFieldOptions(kind, members);
  const { can } = useCapabilities();
  const veo = useVeoAgentInfo(canManage);
  const {
    filters,
    setFilters,
    searchInput,
    setSearchInput,
    query,
    inUse,
    narrowed,
    clear,
  } = useSupportFilters(kind);

  const list = useStaffSupportTickets(query);
  const tickets = list.data?.pages.flatMap((loaded) => loaded.tickets) ?? [];
  // What is open and listed now, for an answer that comes later.
  const latestView = useRef({ selectedId, query, tickets });
  useEffect(() => {
    latestView.current = { selectedId, query, tickets };
  });

  // The open one is kept in the address, so it can be shared and reloaded.
  const select = useCallback(
    (ticketId: string | null) => {
      // The bar, not the last render, which may miss a filter just set.
      const next = new URLSearchParams(window.location.search);
      if (ticketId) next.set("ticket", shortId(ticketId));
      else next.delete("ticket");
      // Only the link it was opened with points at a note.
      next.delete("note");
      navigateItem(`?${next}`, {
        open: Boolean(latestView.current.selectedId),
        closes: ticketId === null,
        own: ["ticket"],
      });
    },
    [navigateItem],
  );
  // One report of a row that stands for several opens the row.
  const selectedIndex = tickets.findIndex(
    (ticket) =>
      ticket.id === selectedId ||
      ticket.repeats?.some((repeat) => repeat.id === selectedId),
  );
  const selectedTicket = selectedIndex >= 0 ? tickets[selectedIndex] : null;
  const prevId = selectedIndex > 0 ? tickets[selectedIndex - 1]?.id : undefined;
  const nextId =
    selectedIndex >= 0 ? tickets[selectedIndex + 1]?.id : undefined;

  const [notice, setNotice] = useState<ListNoticeMessage | null>(null);
  const clearNotice = useCallback(() => setNotice(null), []);
  const { changeRow, changing, isListed } = useChangeSupportRow();
  const change = useCallback(
    async (
      ticket: SupportAdminTicketSummary,
      { body, undo, said }: RowChange,
    ) => {
      const repeatIds = ticket.repeats
        ?.map((repeat) => repeat.id)
        .filter((id) => id !== ticket.id);
      const row = repeatIds?.length ? { repeatIds } : {};
      /** `seen`: what stood there, so that a colleague's change since wins. */
      const send = (values: typeof body, seen: typeof body, undoes = false) =>
        changeRow({
          ticketId: ticket.id,
          body: {
            ...values,
            ...row,
            // A server older than the page knows neither, nor `repeats`.
            ...(ticket.repeats
              ? { seen, ...(undoes ? { undo: true } : {}) }
              : {}),
          },
        });
      setNotice(null);
      try {
        const { senderTold } = await send(body, undo);
        const listed = isListed(latestView.current.query, ticket.id);
        if (listed) return;
        setNotice({
          text:
            listed === null
              ? `${said}. The list could not be loaded again.`
              : `${said}. It left this list.`,
          onUndo: () => {
            setNotice(null);
            send(undo, body, true).then(
              () =>
                setNotice({
                  text: senderTold
                    ? `Undone. ${ticket.requester.name.split(" ")[0]} was already told, in a chat message, that it was done.`
                    : "Undone.",
                }),
              (error: { message: string }) =>
                setNotice({ text: error.message, tone: "error" }),
            );
          },
        });
      } catch (error) {
        setNotice({
          text: (error as { message: string }).message,
          tone: "error",
        });
      }
    },
    [changeRow, isListed],
  );

  const filterBar = (
    <SupportFiltersBar
      narrow={narrow}
      kind={kind}
      members={members}
      filters={filters}
      onChange={setFilters}
      inUse={inUse}
      narrowed={narrowed}
      total={list.data?.pages[0]?.totalCount}
      onClear={clear}
    />
  );

  return (
    <main
      {...pageProps}
      className={supportInboxPageClasses}
      aria-labelledby="support-inbox-title"
    >
      <div className="grid grid-cols-[minmax(max-content,1fr)_minmax(0,318px)_auto] items-start gap-x-3 group-data-narrow/support:grid-cols-[minmax(0,1fr)_auto] group-data-narrow/support:gap-y-3.5 max-[359px]:grid-cols-1!">
        <InboxHeading kind={kind} narrow={narrow} />
        <div
          className={`flex gap-2.5 ${canManage ? "" : "col-span-2"} group-data-narrow/support:col-span-full group-data-narrow/support:row-start-2 max-[359px]:row-start-3!`}
        >
          <SearchField
            value={searchInput}
            onChange={setSearchInput}
            label={page.search}
            placeholder={page.search}
            shortcut
            className="@max-[860px]/support:[&_kbd]:hidden"
          />
          {/* In a narrow list the filters are one button here. */}
          {narrow ? filterBar : null}
        </div>
        {canManage ? (
          <div className="flex gap-2.5 max-[359px]:justify-self-start">
            {veo.data ? (
              <Link
                to="/support-inbox/veo"
                className={`${filterTriggerClasses} no-underline`}
              >
                <ChatsCircle size={17} weight="duotone" aria-hidden="true" />
                Veo chats
              </Link>
            ) : null}
            {can("platform.settings.update") ? (
              <Link
                to="/platform/ai#veo-areas"
                className={`${filterTriggerClasses} no-underline`}
              >
                <UsersThree size={17} weight="duotone" aria-hidden="true" />
                Auto-assign
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>

      {kind === "feedback" ? (
        <FeedbackSummary stats={stats.data?.feedback} />
      ) : null}

      {narrow ? null : filterBar}

      {list.isPending ? (
        <ListSkeleton />
      ) : list.error && tickets.length === 0 ? (
        <ElevatedCard padded className="text-sm text-(--muted)">
          {list.error.message}{" "}
          <button
            type="button"
            onClick={() => void list.refetch()}
            className="font-semibold text-(--accent-ink,var(--accent)) hover:underline"
          >
            Try again
          </button>
        </ElevatedCard>
      ) : tickets.length === 0 ? (
        <EmptyList
          kind={kind}
          query={query}
          narrowed={narrowed}
          statusUntouched={
            filters.status.selected.join() ===
              defaultFilters(kind).status.selected.join() &&
            filters.status.mode === "include"
          }
          onClear={clear}
          onShowResolved={() =>
            setFilters({
              ...filters,
              status: { selected: ["resolved"], mode: "include" },
            })
          }
        />
      ) : (
        <div className={listClasses}>
          <ul aria-label={page.list} className="m-0 list-none p-0">
            {tickets.map((ticket) => (
              <TicketRow
                key={ticket.id}
                ticket={ticket}
                open={ticket === selectedTicket}
                options={options}
                canManage={canManage}
                busy={changing}
                onOpen={select}
                onChange={change}
              />
            ))}
          </ul>
          {list.isFetchNextPageError && !list.isFetchingNextPage ? (
            <InfiniteListEnd
              hasNextPage={list.hasNextPage}
              isFetchingNextPage={list.isFetchingNextPage}
              isFetchNextPageError
              fetchNextPage={() => list.fetchNextPage()}
              label={page.noun}
            />
          ) : list.hasNextPage ? (
            <button
              type="button"
              onClick={() => void list.fetchNextPage()}
              disabled={list.isFetchingNextPage}
              className="h-12 w-full border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-sm font-semibold text-(--text-secondary) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) disabled:opacity-60"
            >
              {list.isFetchingNextPage ? "Loading…" : "Show more"}
            </button>
          ) : null}
        </div>
      )}

      <ListNotice notice={notice} onDone={clearNotice} />

      {/* The open report or feedback, in the Discussions page's side panel. */}
      <StaffTicketPanel
        ticketId={selectedId}
        ticketNumber={
          selectedTicket?.repeats?.find((repeat) => repeat.id === selectedId)
            ?.number ??
          selectedTicket?.number ??
          null
        }
        repeats={selectedTicket?.repeats ?? []}
        canManage={canManage}
        onClose={() => select(null)}
        onReopen={select}
        step={{
          hasPrev: selectedIndex > 0,
          hasNext:
            selectedIndex >= 0 &&
            (selectedIndex < tickets.length - 1 || Boolean(list.hasNextPage)),
          onPrev: () => {
            if (prevId) select(prevId);
          },
          onNext: () => {
            if (nextId) {
              select(nextId);
              return;
            }
            // The last one loaded: bring the next page and open its first.
            if (!list.hasNextPage || list.isFetchingNextPage) return;
            const requested = { selectedId, query };
            void list.fetchNextPage().then((result) => {
              // Another one opened, or the filters changed, while it loaded.
              const current = latestView.current;
              if (
                current.selectedId !== requested.selectedId ||
                current.query !== requested.query
              )
                return;
              const first = result.data?.pages.at(-1)?.tickets[0];
              if (first) select(first.id);
            });
          },
        }}
      />
    </main>
  );
}

const listClasses =
  "overflow-clip rounded-2xl bg-(--card-surface) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_5%,transparent)]";

function EmptyList({
  kind,
  query,
  narrowed,
  statusUntouched,
  onClear,
  onShowResolved,
}: {
  kind: SupportTicketKind;
  query: Parameters<typeof useStaffSupportTickets>[0];
  narrowed: boolean;
  statusUntouched: boolean;
  onClear: () => void;
  onShowResolved: () => void;
}) {
  // Looked for among the active ones only: say when the match is resolved.
  const lookInResolved = kind === "problem" && narrowed && statusUntouched;
  const resolved = useStaffSupportTickets(
    { ...query, statuses: "resolved", statusMode: "include" },
    lookInResolved,
  );
  const resolvedCount = lookInResolved
    ? (resolved.data?.pages[0]?.totalCount ?? 0)
    : 0;
  const buttonClasses =
    "mt-2 h-10 rounded-lg bg-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 text-sm font-semibold text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)";
  return (
    <div
      className={`${listClasses} flex flex-col items-center gap-1.5 px-5 py-12 text-center`}
    >
      <Tray
        size={36}
        weight="duotone"
        className="text-(--muted)"
        aria-hidden="true"
      />
      <p className="m-0 font-semibold text-(--text)">
        {kind === "problem" ? "No reports here" : "No feedback here"}
      </p>
      <p className="m-0 text-sm text-(--muted)">
        {resolvedCount > 0
          ? resolvedCount === 1
            ? "1 resolved report matches."
            : `${resolvedCount} resolved reports match.`
          : narrowed
            ? "Nothing matches these filters."
            : kind === "problem"
              ? "Nice work: nothing is waiting."
              : "When learners send feedback, it shows up here."}
      </p>
      {resolvedCount > 0 ? (
        <button
          type="button"
          onClick={onShowResolved}
          className={buttonClasses}
        >
          Show resolved
        </button>
      ) : narrowed ? (
        <button type="button" onClick={onClear} className={buttonClasses}>
          Clear filters
        </button>
      ) : null}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className={listClasses} aria-hidden="true">
      {[0, 1, 2, 3, 4].map((row) => (
        <div
          key={row}
          className="grid grid-cols-[44px_132px_minmax(0,1fr)] gap-x-4.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-5.5 py-4 first:border-t-0 group-data-narrow/support:grid-cols-[44px_minmax(0,1fr)] group-data-narrow/support:px-4"
        >
          <span className="size-11 rounded-full bg-[color-mix(in_srgb,var(--text)_8%,transparent)]" />
          <span className="flex flex-col gap-2.5 pt-1.5">
            <span className="h-3.5 w-24 rounded bg-[color-mix(in_srgb,var(--text)_8%,transparent)]" />
            <span className="h-3 w-16 rounded bg-[color-mix(in_srgb,var(--text)_8%,transparent)]" />
          </span>
          <span className="flex flex-col gap-2.5 pt-1.5 group-data-narrow/support:col-span-full group-data-narrow/support:mt-2">
            <span className="h-3.5 w-4/5 rounded bg-[color-mix(in_srgb,var(--text)_8%,transparent)]" />
            <span className="h-3 w-2/5 rounded bg-[color-mix(in_srgb,var(--text)_8%,transparent)]" />
          </span>
        </div>
      ))}
    </div>
  );
}

function InboxSkeleton({ kind }: { kind: SupportTicketKind }) {
  const { narrow, pageProps } = useNarrowSupportList();
  return (
    <main {...pageProps} className={supportInboxPageClasses} aria-busy="true">
      <InboxHeading kind={kind} narrow={narrow} />
      <ListSkeleton />
    </main>
  );
}

function AccessDenied() {
  const navigate = useNavigate();
  return (
    <main className={supportInboxPageClasses}>
      <ElevatedCard
        as="div"
        className="mx-auto mt-6 grid max-w-xl place-items-center p-10 text-center"
      >
        <span className="flex size-11 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent-ink,var(--accent))">
          <ShieldWarning size={24} weight="bold" />
        </span>
        <h1 className="mt-3 text-lg font-semibold">Access denied</h1>
        <p className="mt-1 max-w-md text-sm text-(--muted)">
          Your roles do not include reading reports and feedback.
        </p>
        <button
          type="button"
          onClick={() => navigate("/")}
          className="mt-4 inline-flex h-10 items-center rounded-lg bg-(--accent) px-4 text-sm font-semibold text-(--on-accent) hover:bg-(--accent-hover)"
        >
          Return home
        </button>
      </ElevatedCard>
    </main>
  );
}
