import { ShieldWarningIcon as ShieldWarning } from "@phosphor-icons/react/ShieldWarning";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { TrayIcon as Tray } from "@phosphor-icons/react/Tray";
import type {
  SupportAdminTicketSummary,
  SupportTicketCategory,
  SupportTicketKind,
  SupportTicketStatus,
} from "@veolms/contracts/support";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { ElevatedCard } from "../../components/ElevatedCard";
import { filterTriggerClasses } from "../../components/FilterDropdown";
import { ListFilters } from "../../components/ListFilters";
import { PageHeading } from "../../components/PageHeading";
import { TimeAgo } from "../../components/TimeAgo";
import { DiscussionAvatar } from "../../learning/DiscussionAvatar";
import { useCapabilities } from "../../services/authorization";
import {
  getApplicationScrollElement,
  scrollApplicationTo,
  withKeepScroll,
} from "../../shell/applicationScroll";
import {
  useStaffSupportStats,
  useStaffSupportTickets,
  useSupportTeam,
  type SupportAdminFilters,
} from "../../services/support";
import { useAuthStore } from "../../store/auth.store";
import type { ThemedSelectOption } from "../../ThemedSelect";
import {
  CategoryBadge,
  FEEDBACK_CATEGORY_ORDER,
  FEEDBACK_STATUS_ORDER,
  PROBLEM_CATEGORY_ORDER,
  PROBLEM_STATUS_ORDER,
  RatingFace,
  StatusChip,
  SUPPORT_CATEGORIES,
  SUPPORT_RATINGS,
  SUPPORT_STATUSES,
} from "../supportCatalog";
import { supportInboxPageClasses } from "../supportLayout";
import { AutoAssignPanel } from "./AutoAssignPanel";
import { FeedbackSummary } from "./FeedbackSummary";
import { StaffTicketPanel } from "./StaffTicketPanel";
import {
  AssigneeAvatar,
  PriorityIcon,
  QUEUE_PRIORITIES,
  StatusIcon,
} from "./supportQueueCatalog";

const ALL = "all";
/** Reports not resolved yet. */
const ACTIVE = "active";
const ANYONE = "anyone";
type StatusFilter = SupportTicketStatus | typeof ALL | typeof ACTIVE;

/** /support-inbox(/feedback): what learners reported and the feedback they sent. */
export function SupportInboxPage() {
  const capabilities = useCapabilities();
  if (capabilities.isLoading) {
    return <InboxSkeleton />;
  }
  if (!capabilities.can("support.read")) return <AccessDenied />;
  return <SupportInbox canManage={capabilities.can("support.manage")} />;
}

function SupportInbox({ canManage }: { canManage: boolean }) {
  const { inboxTab } = useParams();
  const kind: SupportTicketKind =
    inboxTab === "feedback" ? "feedback" : "problem";
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("ticket");
  const stats = useStaffSupportStats();
  const viewerId = useAuthStore((state) => state.user?.id);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Reports open on what is still to do; feedback on all of it.
  const defaultStatus = kind === "problem" ? ACTIVE : ALL;
  const [status, setStatus] = useState<StatusFilter>(defaultStatus);
  const [category, setCategory] = useState<SupportTicketCategory | typeof ALL>(
    ALL,
  );
  const [rating, setRating] = useState<string>(ALL);
  const [assignee, setAssignee] = useState<string>(ANYONE);
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const team = useSupportTeam(canManage);
  const [autoAssignOpen, setAutoAssignOpen] = useState(false);
  // Filters belong to one tab.
  useEffect(() => {
    setStatus(kind === "problem" ? ACTIVE : ALL);
    setCategory(ALL);
    setRating(ALL);
    setAssignee(ANYONE);
  }, [kind]);

  const filters = useMemo<SupportAdminFilters>(
    () => ({
      kind,
      sort,
      ...(status === ACTIVE
        ? { active: true }
        : status !== ALL
          ? { status }
          : {}),
      ...(category !== ALL ? { category } : {}),
      ...(rating !== ALL ? { rating: Number(rating) } : {}),
      ...(assignee !== ANYONE ? { assignee } : {}),
      ...(search ? { search } : {}),
    }),
    [kind, sort, status, category, rating, assignee, search],
  );
  // What is open and listed now, for a page that finishes loading later.
  const latestView = useRef({ selectedId, filters });
  useEffect(() => {
    latestView.current = { selectedId, filters };
  });
  const list = useStaffSupportTickets(filters);
  const tickets = list.data?.pages.flatMap((page) => page.tickets) ?? [];
  const total = list.data?.pages[0]?.totalCount ?? 0;

  // The open one is kept in the address, so it can be shared and reloaded.
  // Stepping to the next one replaces the entry rather than adding to it.
  const select = (ticketId: string | null) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (ticketId) next.set("ticket", ticketId);
        else next.delete("ticket");
        return next;
      },
      // Only the open one changes: the page keeps its scroll position.
      { replace: Boolean(selectedId), state: withKeepScroll(null) },
    );
  };
  const selectedIndex = tickets.findIndex((ticket) => ticket.id === selectedId);
  const selectedTicket = selectedIndex >= 0 ? tickets[selectedIndex] : null;
  const prevId = selectedIndex > 0 ? tickets[selectedIndex - 1]?.id : undefined;
  const nextId =
    selectedIndex >= 0 ? tickets[selectedIndex + 1]?.id : undefined;

  const problems = stats.data?.problems;
  const feedback = stats.data?.feedback;

  return (
    <main
      className={supportInboxPageClasses}
      aria-labelledby="support-inbox-title"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeading
          id="support-inbox-title"
          title="Support"
          description="Problems reported by learners, and their feedback on ProCodrr."
        />
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {canManage ? (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setAutoAssignOpen(true)}
              className={filterTriggerClasses}
            >
              <UsersThree size={16} weight="duotone" aria-hidden="true" />
              Auto-assign
            </button>
          ) : null}
        </div>
      </div>
      {autoAssignOpen ? (
        <AutoAssignPanel onClose={() => setAutoAssignOpen(false)} />
      ) : null}

      <nav
        aria-label="Support"
        className="flex gap-1 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)]"
      >
        <InboxTab
          to="/support-inbox"
          active={kind === "problem"}
          label="Reports"
        >
          {problems
            ? `${problems.open + problems.in_progress + problems.waiting} active`
            : null}
        </InboxTab>
        <InboxTab
          to="/support-inbox/feedback"
          active={kind === "feedback"}
          label="Feedback"
        >
          {feedback ? `${feedback.new} new` : null}
        </InboxTab>
      </nav>

      {kind === "feedback" ? <FeedbackSummary stats={feedback} /> : null}

      <ListFilters
        search={{
          value: searchInput,
          onChange: setSearchInput,
          placeholder: "Search by name, email, text or #number",
          label: kind === "problem" ? "Search reports" : "Search feedback",
        }}
        filters={[
          {
            id: "support-status-filter",
            name: "Status",
            value: status,
            initial: defaultStatus,
            showInitial: kind === "problem",
            options:
              kind === "problem"
                ? [
                    counted(
                      ACTIVE,
                      "All active",
                      problems &&
                        problems.open + problems.in_progress + problems.waiting,
                    ),
                    ...PROBLEM_STATUS_ORDER.map((value) =>
                      counted(
                        value,
                        SUPPORT_STATUSES[value].staffLabel,
                        problems?.[value],
                        <StatusIcon status={value} size={14} />,
                      ),
                    ),
                  ]
                : [
                    counted(ALL, "Any status", feedback?.total),
                    ...FEEDBACK_STATUS_ORDER.map((value) =>
                      counted(
                        value,
                        SUPPORT_STATUSES[value].staffLabel,
                        feedback?.[value],
                        <StatusIcon status={value} size={14} />,
                      ),
                    ),
                  ],
            onChange: (value) => setStatus(value as StatusFilter),
          },
          {
            id: "support-assignee-filter",
            name: "Assignee",
            value: assignee,
            initial: ANYONE,
            options: [
              [ANYONE, "Anyone"],
              counted(
                "me",
                "Assigned to me",
                kind === "problem"
                  ? problems?.assignedToMe
                  : feedback?.assignedToMe,
              ),
              ["none", "Unassigned"],
              ...(team.data?.members ?? [])
                .filter((member) => member.id !== viewerId)
                .map((member) => [member.id, member.name] as const),
            ],
            onChange: setAssignee,
          },
          {
            id: "support-category-filter",
            name: kind === "problem" ? "Category" : "Type",
            value: category,
            initial: ALL,
            options:
              kind === "problem"
                ? [
                    [ALL, "All categories"],
                    ...PROBLEM_CATEGORY_ORDER.map(
                      (value) =>
                        [value, SUPPORT_CATEGORIES[value].label] as const,
                    ),
                  ]
                : [
                    counted(ALL, "All types", feedback?.total),
                    ...FEEDBACK_CATEGORY_ORDER.map((value) =>
                      counted(
                        value,
                        SUPPORT_CATEGORIES[value].short,
                        feedback?.[value as "idea"],
                      ),
                    ),
                  ],
            onChange: (value) =>
              setCategory(value as SupportTicketCategory | typeof ALL),
          },
          ...(kind === "feedback"
            ? [
                {
                  id: "support-rating-filter",
                  name: "Rating",
                  value: rating,
                  initial: ALL,
                  options: [
                    [ALL, "All ratings"] as const,
                    ...[...SUPPORT_RATINGS]
                      .reverse()
                      .map((item) => [String(item.value), item.label] as const),
                  ],
                  onChange: setRating,
                },
              ]
            : []),
        ]}
        sort={{
          id: "support-sort",
          value: sort,
          options: [
            ["newest", "Newest first"],
            ["oldest", "Oldest first"],
          ],
          onChange: (value) => setSort(value as "newest" | "oldest"),
        }}
        count={
          list.data
            ? kind === "problem"
              ? `${total} ${total === 1 ? "report" : "reports"}`
              : `${total} feedback`
            : undefined
        }
      />

      <div>
        {list.isPending ? (
          <ListSkeleton />
        ) : list.error && !list.data ? (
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
          <ElevatedCard
            padded
            className="flex flex-col items-center gap-2 py-12 text-center"
          >
            <Tray
              size={36}
              weight="duotone"
              className="text-(--accent-ink,var(--accent))"
              aria-hidden="true"
            />
            <p className="m-0 font-semibold text-(--text)">
              {kind === "problem" ? "No reports here" : "No feedback here"}
            </p>
            <p className="m-0 text-sm text-(--muted)">
              {search ||
              status !== defaultStatus ||
              category !== ALL ||
              rating !== ALL ||
              assignee !== ANYONE
                ? "Nothing matches these filters."
                : kind === "problem"
                  ? "Nice work: nothing is waiting."
                  : "When learners send feedback, it shows up here."}
            </p>
          </ElevatedCard>
        ) : (
          <div className="flex flex-col gap-3">
            <ul
              className={`m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-2.5 p-0 ${kind === "feedback" ? "2xl:grid-cols-2" : ""}`}
            >
              {tickets.map((ticket) => (
                <TicketCard
                  key={ticket.id}
                  ticket={ticket}
                  selected={ticket.id === selectedId}
                  onSelect={() => select(ticket.id)}
                />
              ))}
            </ul>
            {list.isFetchNextPageError && !list.isFetchingNextPage ? (
              <InfiniteListEnd
                hasNextPage={list.hasNextPage}
                isFetchingNextPage={list.isFetchingNextPage}
                isFetchNextPageError
                fetchNextPage={() => list.fetchNextPage()}
                label={kind === "problem" ? "reports" : "feedback"}
              />
            ) : list.hasNextPage ? (
              <button
                type="button"
                onClick={() => void list.fetchNextPage()}
                disabled={list.isFetchingNextPage}
                className="h-10 rounded-lg bg-(--surface-strong) text-sm font-semibold text-(--text-secondary) hover:bg-(--hover) hover:text-(--text) disabled:opacity-60"
              >
                {list.isFetchingNextPage ? "Loading…" : "Show more"}
              </button>
            ) : null}
          </div>
        )}
      </div>

      {/* The open report or feedback, in the Discussions page's side panel. */}
      <StaffTicketPanel
        ticketId={selectedId}
        ticketNumber={selectedTicket?.number ?? null}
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
            const requested = { selectedId, filters };
            void list.fetchNextPage().then((result) => {
              // Another one opened, or the filters changed, while it loaded.
              const current = latestView.current;
              if (
                current.selectedId !== requested.selectedId ||
                current.filters !== requested.filters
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

function InboxTab({
  to,
  active,
  label,
  children,
}: {
  to: string;
  active: boolean;
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      aria-current={active ? "page" : undefined}
      className="-mb-px inline-flex h-11 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-semibold text-(--muted) no-underline transition-colors hover:text-(--text) aria-[current=page]:border-(--accent) aria-[current=page]:text-(--text)"
    >
      {label}
      {children ? (
        <span className="rounded-full bg-(--surface-strong) px-2 py-0.5 text-xs font-semibold text-(--text-secondary)">
          {children}
        </span>
      ) : null}
    </Link>
  );
}

/** A choice of a filter, with how many it would show. */
const counted = (
  value: string,
  label: string,
  count: number | undefined,
  flag?: ReactNode,
): ThemedSelectOption =>
  [
    value,
    label,
    { flag, ...(count === undefined ? {} : { label: `${label} (${count})` }) },
  ] as const;

function TicketCard({
  ticket,
  selected,
  onSelect,
}: {
  ticket: SupportAdminTicketSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  const rating = SUPPORT_RATINGS.find((item) => item.value === ticket.rating);
  const isFeedback = ticket.kind === "feedback";
  const itemRef = useRef<HTMLLIElement>(null);
  // Stepped to with the panel's arrows: brought to the middle of the list
  // when it is not fully in view, as on the Discussions page.
  useEffect(() => {
    if (selected) revealInList(itemRef.current);
  }, [selected]);
  return (
    <li ref={itemRef}>
      <ElevatedCard
        as="button"
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
        className="flex w-full flex-col gap-2.5 px-4 py-3.5 text-left item-look"
      >
        <span className="flex w-full items-start gap-3">
          {isFeedback && rating ? (
            <span
              className="grid size-10 shrink-0 place-items-center rounded-xl"
              style={{
                color: rating.color,
                backgroundColor: `color-mix(in srgb, ${rating.color} 14%, transparent)`,
              }}
              aria-hidden="true"
            >
              <RatingFace rating={rating.value} size={24} />
            </span>
          ) : (
            <CategoryBadge category={ticket.category} />
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-start gap-2">
              {ticket.unread ? (
                <span
                  className="mt-1.5 size-2 shrink-0 rounded-full bg-(--accent)"
                  aria-label="New"
                />
              ) : null}
              <span
                className={`line-clamp-2 text-[0.92rem] leading-snug [overflow-wrap:anywhere] text-(--text) ${ticket.unread ? "font-bold" : "font-semibold"}`}
              >
                {isFeedback ? ticket.snippet : ticket.title}
              </span>
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-(--muted)">
              <span
                className="font-semibold"
                style={{ color: SUPPORT_CATEGORIES[ticket.category].color }}
              >
                {SUPPORT_CATEGORIES[ticket.category].short}
              </span>
              {rating && isFeedback ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{rating.label}</span>
                </>
              ) : null}
              <span aria-hidden="true">·</span>
              <span>#{ticket.number}</span>
              <span aria-hidden="true">·</span>
              <TimeAgo value={ticket.createdAt} />
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1.5">
            <StatusChip status={ticket.status} staff />
            {ticket.priority ? (
              <span
                className="inline-flex items-center gap-1 text-[0.7rem] font-semibold text-(--muted)"
                title={`Priority: ${QUEUE_PRIORITIES[ticket.priority].label}`}
              >
                <PriorityIcon priority={ticket.priority} size={13} />
                {QUEUE_PRIORITIES[ticket.priority].label}
              </span>
            ) : null}
          </span>
        </span>
        {isFeedback ? null : (
          <span className="line-clamp-2 text-[0.82rem] leading-5 text-(--text-secondary)">
            {ticket.snippet}
          </span>
        )}
        <span className="flex w-full items-center gap-2 text-xs text-(--muted)">
          <DiscussionAvatar
            src={ticket.requester.avatarUrl}
            className="size-5"
            width={20}
            height={20}
          />
          <span className="truncate font-medium text-(--text-secondary)">
            {ticket.requester.name}
          </span>
          {ticket.pageLabel ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate">{ticket.pageLabel}</span>
            </>
          ) : null}
          {isFeedback && ticket.contactAllowed ? (
            <span className="ml-auto shrink-0 rounded-full bg-emerald-400/12 px-2 py-0.5 font-semibold text-emerald-700 [:root[data-theme=dark]_&]:text-emerald-300">
              Can contact
            </span>
          ) : null}
          {ticket.replyCount > 0 ? (
            <span
              className={`shrink-0 ${isFeedback && ticket.contactAllowed ? "" : "ml-auto"}`}
            >
              {ticket.replyCount}{" "}
              {ticket.replyCount === 1 ? "reply" : "replies"}
            </span>
          ) : null}
          {/* Who works on it, at the card's bottom-right. */}
          <span
            className={`shrink-0 ${ticket.replyCount > 0 || (isFeedback && ticket.contactAllowed) ? "" : "ml-auto"}`}
            title={
              ticket.assignee
                ? `Assigned to ${ticket.assignee.name}`
                : "Unassigned"
            }
          >
            <AssigneeAvatar person={ticket.assignee} size={22} />
            <span className="sr-only">
              {ticket.assignee
                ? `Assigned to ${ticket.assignee.name}`
                : "Unassigned"}
            </span>
          </span>
        </span>
      </ElevatedCard>
    </li>
  );
}

function revealInList(item: HTMLElement | null) {
  if (!item) return;
  const scroller = getApplicationScrollElement();
  const view = scroller?.getBoundingClientRect() ?? {
    top: 0,
    bottom: window.innerHeight,
    height: window.innerHeight,
  };
  const rect = item.getBoundingClientRect();
  if (rect.top >= view.top && rect.bottom <= view.bottom) return;
  const current = scroller ? scroller.scrollTop : window.scrollY;
  scrollApplicationTo({
    top: current + rect.top - view.top - (view.height - rect.height) / 2,
    behavior: "smooth",
  });
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-2.5" aria-hidden="true">
      {[0, 1, 2, 3].map((row) => (
        <ElevatedCard
          key={row}
          as="div"
          className="flex items-start gap-3 px-4 py-4"
        >
          <span className="size-10 rounded-xl bg-(--surface-strong)" />
          <span className="flex-1">
            <span className="block h-3.5 w-1/2 rounded bg-(--surface-strong)" />
            <span className="mt-2 block h-3 w-1/3 rounded bg-(--surface-strong)" />
            <span className="mt-3 block h-3 w-4/5 rounded bg-(--surface-strong)" />
          </span>
        </ElevatedCard>
      ))}
    </div>
  );
}

function InboxSkeleton() {
  return (
    <main className={supportInboxPageClasses} aria-busy="true">
      <span className="block h-9 w-40 rounded-lg bg-(--surface-strong)" />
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
