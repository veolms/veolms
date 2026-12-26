import { useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { BellIcon as Bell } from "@phosphor-icons/react/Bell";
import { ChecksIcon as Checks } from "@phosphor-icons/react/Checks";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { XIcon as X } from "@phosphor-icons/react/X";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSwitchItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useCurrentUser } from "../services/auth";
import { useCourses } from "../services/courses";
import { useEnrolledCourses } from "../services/enrollments";
import { hasAdminRole } from "../shell/workspaceRole";
import { ThemedSelect } from "../ThemedSelect";
import { ChatNotificationsCard } from "./ChatNotificationsCard";
import { NotificationCard } from "./NotificationCard";
import {
  createNotificationRowMenu,
  NotificationRowMenu,
} from "./NotificationRowMenu";
import type { NotificationDateGroup } from "./notificationsData";
import { useNotificationsFilter } from "./useNotificationsFilter";

export interface NotificationsPanelProps {
  /** Opens a notification's link, or the settings. */
  onNavigate?: (destination: string) => void;
  /** Shown as the × in the header. */
  onClose?: () => void;
  closeRef?: Ref<HTMLButtonElement>;
  setNotice?: (message: string) => void;
}

const DATE_GROUPS: readonly [NotificationDateGroup, string][] = [
  ["today", "Today"],
  ["week", "This week"],
  ["earlier", "Earlier"],
];

const iconButton =
  "relative tap-area inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--accent)";

/* Lines and field fills mixed from the text colour, so they show on every
   palette (some have a transparent --border). */
const fieldFill = "bg-[color-mix(in_srgb,var(--text)_8%,var(--card-surface))]";

/**
 * The bell's drawer: one list of notifications, newest first, grouped by
 * day. Unread ones are highlighted; a row's menu marks it read or unread.
 */
export function NotificationsPanel({
  onNavigate,
  onClose,
  closeRef,
  setNotice,
}: NotificationsPanelProps) {
  const {
    groupedNotifications,
    totalFilteredCount,
    unreadOnly,
    setUnreadOnly,
    course,
    setCourse,
    searchQuery,
    setSearchQuery,
    resetFilters,
    unreadCount,
    markAllAsRead,
    markAsRead,
    markAsUnread,
    deleteNotification,
    isLoading,
    isError,
    hasNextPage,
    isFetchingNextPage,
    loadMore,
    refetch,
  } = useNotificationsFilter(setNotice);

  const [rowMenu] = useState(createNotificationRowMenu);
  const [menuRow, setMenuRow] = useState<string | null>(null);

  // The drawer closes itself before it navigates.
  const open = (destination: string) => onNavigate?.(destination);

  // J / K move between rows, U toggles read.
  const handleKeys = (event: KeyboardEvent<HTMLElement>) => {
    const row = event.target as HTMLElement;
    if (row.tagName !== "ARTICLE" || event.metaKey || event.ctrlKey) return;
    const key = event.key.toLowerCase();
    const rows = [
      ...event.currentTarget.querySelectorAll<HTMLElement>("article"),
    ];
    const index = rows.indexOf(row);
    if (key === "j" || key === "k") {
      event.preventDefault();
      rows[index + (key === "j" ? 1 : -1)]?.focus();
    } else if (key === "u") {
      if (row.dataset.read === "true") markAsUnread(row.id);
      else markAsRead(row.id);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 shrink-0 items-center pr-2 pl-5 sm:pl-6">
        <h2
          id="notifications-panel-title"
          className="m-0 flex flex-1 items-center gap-2 text-lg font-bold tracking-tight text-(--text)"
        >
          Notifications
          {unreadCount > 0 && (
            <span className="min-w-5 rounded-full bg-(--accent) px-1.5 text-center text-[0.72rem] leading-5 font-bold tabular-nums text-(--on-accent,#ffffff)">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </h2>
        <DropdownMenu>
          <DropdownMenuTrigger
            className={iconButton}
            aria-label="Notification options"
            title="More"
          >
            <DotsThreeVertical size={22} weight="bold" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60 min-w-0">
            <DropdownMenuSwitchItem
              checked={unreadOnly}
              onCheckedChange={setUnreadOnly}
            >
              Show unread only
            </DropdownMenuSwitchItem>
            <DropdownMenuItem
              onClick={markAllAsRead}
              disabled={unreadCount === 0}
            >
              <Checks size={18} aria-hidden="true" /> Mark all as read
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => open("/settings/notifications")}>
              <GearSix size={18} aria-hidden="true" /> Notification settings
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {onClose && (
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            title="Close"
            className={iconButton}
          >
            <X size={20} />
          </button>
        )}
      </header>

      <NotificationFilters
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        course={course}
        onCourseChange={setCourse}
      />

      {unreadOnly && (
        <div className="flex shrink-0 items-center justify-between gap-3 bg-(--accent-soft) py-1.5 pr-3 pl-5 text-[13px] text-(--text) sm:pr-4 sm:pl-6">
          Showing unread only
          <button
            type="button"
            onClick={() => setUnreadOnly(false)}
            className="cursor-pointer rounded-full px-2.5 py-1 text-[13px]! font-semibold! text-(--accent-ink) hover:bg-(--hover)"
          >
            Show all
          </button>
        </div>
      )}

      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-4 sm:px-2"
        onKeyDown={handleKeys}
      >
        <ChatNotificationsCard show={unreadCount > 0} onNotice={setNotice} />

        {isLoading ? (
          <NotificationSkeleton />
        ) : isError ? (
          <EmptyState
            icon={<WarningCircle size={26} weight="duotone" />}
            title="Couldn't load notifications"
            text="Check your connection and try again."
            action={{ label: "Try again", onClick: refetch }}
          />
        ) : totalFilteredCount === 0 ? (
          <EmptyState
            icon={<Bell size={26} weight="duotone" />}
            title={
              course || searchQuery.trim()
                ? "No matching notifications"
                : unreadOnly
                  ? "No unread notifications"
                  : "You're all caught up"
            }
            text={
              course || searchQuery.trim()
                ? "Try another course or search."
                : "Replies, live classes and course updates will show up here."
            }
            {...(unreadOnly || course || searchQuery.trim()
              ? { action: { label: "Show all", onClick: resetFilters } }
              : {})}
          />
        ) : (
          <>
            {DATE_GROUPS.map(([group, label]) =>
              groupedNotifications[group].length > 0 ? (
                <section key={group} aria-label={label}>
                  <h3 className="m-0 px-4 pt-4 pb-1 text-[0.82rem] font-semibold text-(--muted)">
                    {label}
                  </h3>
                  <div className="flex flex-col gap-0.5">
                    {groupedNotifications[group].map((item) => (
                      <NotificationCard
                        key={item.id}
                        notification={item}
                        menu={rowMenu}
                        menuOpen={menuRow === item.id}
                        onMarkRead={markAsRead}
                        onOpen={open}
                      />
                    ))}
                  </div>
                </section>
              ) : null,
            )}
            <NotificationRowMenu
              handle={rowMenu}
              onOpenRow={setMenuRow}
              onMarkRead={markAsRead}
              onMarkUnread={markAsUnread}
              onDelete={deleteNotification}
            />
            <InfiniteListEnd
              hasNextPage={hasNextPage}
              isFetchingNextPage={isFetchingNextPage}
              fetchNextPage={loadMore}
              label="notifications"
            />
          </>
        )}
      </div>
    </div>
  );
}

const skeletonBar =
  "animate-pulse rounded bg-[color-mix(in_srgb,var(--text)_9%,transparent)]";

/** Five rows in the list's shape, while the first ones load. */
function NotificationSkeleton() {
  return (
    <div role="status" aria-label="Loading notifications" className="pt-4">
      {[70, 48, 62, 55, 74].map((width) => (
        <div key={width} className="flex gap-3 py-3 pr-4 pl-4">
          <span className={`${skeletonBar} size-9 shrink-0 rounded-full`} />
          <span className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
            <span
              className={`${skeletonBar} h-3.5`}
              style={{ width: `${width}%` }}
            />
            <span className={`${skeletonBar} h-3 w-11/12`} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Search, and which course's notifications to show. */
function NotificationFilters({
  searchQuery,
  onSearchChange,
  course,
  onCourseChange,
}: {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  course: string;
  onCourseChange: (course: string) => void;
}) {
  // Admins are not enrolled in every course, but get notices from all.
  const isAdmin = hasAdminRole(useCurrentUser().data?.roles);
  const enrolled = useEnrolledCourses();
  const all = useCourses({ enabled: isAdmin });
  const courseOptions: [string, string][] = [
    ["", "All courses"],
    ...(isAdmin
      ? (all.data?.courses ?? []).map((item): [string, string] => [
          item.slug,
          item.title,
        ])
      : (enrolled.data?.courses ?? []).map((item): [string, string] => [
          item.courseSlug,
          item.courseTitle,
        ])),
  ];
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)] px-5 pb-3 sm:px-6">
      <label
        className={`flex h-10 min-w-0 flex-1 cursor-text items-center gap-2.5 rounded-full px-3.5 ${fieldFill} focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-(--accent)`}
      >
        <MagnifyingGlass
          size={17}
          className="shrink-0 text-(--muted)"
          aria-hidden="true"
        />
        <input
          type="search"
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search"
          aria-label="Search notifications"
          // 16px on iPhones, so focusing it does not zoom the page.
          className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[0.9rem]! text-(--text) placeholder-(--muted) outline-none supports-[-webkit-touch-callout:none]:text-base! [&::-webkit-search-cancel-button]:hidden"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear search"
            className="cursor-pointer text-(--muted) hover:text-(--text)"
          >
            <X size={15} />
          </button>
        )}
      </label>
      {courseOptions.length > 1 && (
        <ThemedSelect
          id="notifications-course-filter"
          value={course}
          onValueChange={onCourseChange}
          options={courseOptions}
          ariaLabel="Filter by course"
          searchable={courseOptions.length > 8}
          searchPlaceholder="Search courses"
          // As wide as the name, up to 55% of the row, then "…"; tinted
          // while a course is chosen, so it shows that a filter is on.
          triggerClassName={`[&>:first-child]:block! h-10! min-h-10! w-auto! max-w-[55%]! shrink-0 rounded-full! border-0! px-3.5! text-[0.86rem]! shadow-none! ${
            course
              ? "bg-(--accent-soft)! text-(--accent-ink)!"
              : "bg-[color-mix(in_srgb,var(--text)_8%,var(--card-surface))]! text-(--text)!"
          }`}
        />
      )}
    </div>
  );
}

function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="flex min-h-72 flex-col items-center justify-center px-8 text-center">
      <div
        className="mb-3 flex size-14 items-center justify-center rounded-full bg-(--accent-soft) text-(--accent-ink)"
        aria-hidden="true"
      >
        {icon}
      </div>
      <p className="m-0 text-base font-semibold text-(--text)">{title}</p>
      <p className="m-0 mt-1 max-w-xs text-sm leading-relaxed text-(--muted)">
        {text}
      </p>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-4 h-9 cursor-pointer rounded-full border border-[color-mix(in_srgb,var(--text)_16%,transparent)] px-4 text-sm! font-semibold! text-(--text) hover:bg-(--hover)"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
