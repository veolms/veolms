import type { KeyboardEvent, Ref } from "react";
import { BellIcon as Bell } from "@phosphor-icons/react/Bell";
import { ChecksIcon as Checks } from "@phosphor-icons/react/Checks";
import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { XIcon as X } from "@phosphor-icons/react/X";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { ChatNotificationsCard } from "./ChatNotificationsCard";
import { NotificationCard } from "./NotificationCard";
import type {
  NotificationDateGroup,
  NotificationTabId,
} from "./notificationsData";
import { useNotificationsFilter } from "./useNotificationsFilter";

export interface NotificationsPanelProps {
  /** Opens a notification's link, or the settings. */
  onNavigate?: (destination: string) => void;
  /** Shown as the × in the header: the drawer passes it, the page does not. */
  onClose?: () => void;
  closeRef?: Ref<HTMLButtonElement>;
  setNotice?: (message: string) => void;
}

const TABS: readonly { id: NotificationTabId; label: string }[] = [
  { id: "for-you", label: "For you" },
  { id: "updates", label: "Updates" },
  { id: "done", label: "Done" },
];

const DATE_GROUPS: readonly [NotificationDateGroup, string][] = [
  ["today", "Today"],
  ["week", "This week"],
  ["earlier", "Earlier"],
];

const EMPTY_TEXT: Record<NotificationTabId, string> = {
  "for-you": "Replies, mentions and live classes will show up here.",
  updates: "New lessons, quizzes and announcements will show up here.",
  done: "Notifications you mark done move here.",
};

const iconButton =
  "flex size-9 cursor-pointer items-center justify-center rounded-full text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text)";

/**
 * The notifications list as the bell's drawer shows it (and the
 * /notifications page, for links from pushes and emails): a header with the
 * actions, three tabs, then the rows grouped by day.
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
    activeTab,
    setActiveTab,
    unreadOnly,
    setUnreadOnly,
    tabCounts,
    markAllAsRead,
    markAsRead,
    markAsUnread,
    archiveNotification,
    isLoading,
    isError,
    hasNextPage,
    isFetchingNextPage,
    loadMore,
    refetch,
  } = useNotificationsFilter(setNotice);

  // Navigate first: closing afterwards then leaves the new page in place.
  // Closed first, the drawer's own Back step would undo the navigation.
  const open = (destination: string) => {
    onNavigate?.(destination);
    onClose?.();
  };

  // J / K move between rows, E marks done, U toggles read.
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
    } else if (key === "e" && activeTab !== "done") {
      (rows[index + 1] ?? rows[index - 1])?.focus();
      archiveNotification(row.id);
    } else if (key === "u") {
      if (row.dataset.read === "true") markAsUnread(row.id);
      else markAsRead(row.id);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-(--border) px-4 pt-4 sm:px-5">
        <div className="flex items-center gap-1">
          <h2
            id="notifications-panel-title"
            className="m-0 flex-1 text-lg font-bold tracking-tight text-(--text)"
          >
            Notifications
          </h2>
          <button
            type="button"
            onClick={markAllAsRead}
            aria-label="Mark all as read"
            title="Mark all as read"
            className={iconButton}
          >
            <Checks size={19} />
          </button>
          <button
            type="button"
            onClick={() => open("/settings/notifications")}
            aria-label="Notification settings"
            title="Notification settings"
            className={iconButton}
          >
            <GearSix size={19} />
          </button>
          {onClose && (
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              title="Close"
              className={iconButton}
            >
              <X size={19} />
            </button>
          )}
        </div>

        <div className="mt-3 flex items-center gap-3">
          <nav
            role="tablist"
            aria-label="Notification types"
            className="flex min-w-0 flex-1 gap-3.5 overflow-x-auto sm:gap-4"
          >
            {TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              const count = tab.id === "done" ? 0 : tabCounts[tab.id];
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 pb-2.5 pt-1 text-sm font-semibold transition-colors ${
                    isActive
                      ? "text-(--text)"
                      : "text-(--muted) hover:text-(--text)"
                  }`}
                >
                  {tab.label}
                  {count > 0 && (
                    <span
                      className={`min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-bold ${
                        isActive
                          ? "bg-(--accent) text-(--on-accent,#ffffff)"
                          : "bg-(--surface-strong) text-(--muted)"
                      }`}
                    >
                      {count > 99 ? "99+" : count}
                    </span>
                  )}
                  {isActive && (
                    <span
                      className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-(--accent)"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </nav>
          {activeTab !== "done" && (
            <label className="flex shrink-0 cursor-pointer items-center gap-2 pb-2.5 text-xs font-medium text-(--muted)">
              <span aria-hidden="true" className="hidden sm:inline">
                Unread
              </span>
              <ToggleSwitch
                checked={unreadOnly}
                onChange={setUnreadOnly}
                label="Unread only"
              />
            </label>
          )}
        </div>
      </header>

      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4"
        onKeyDown={handleKeys}
      >
        <ChatNotificationsCard
          show={tabCounts["for-you"] + tabCounts.updates > 0}
          onNotice={setNotice}
        />

        {isLoading ? (
          <CenteredLoadingSpinner
            label="Loading notifications"
            className="min-h-60"
          />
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
              unreadOnly
                ? "No unread notifications"
                : activeTab === "done"
                  ? "Nothing here yet"
                  : "You're all caught up"
            }
            text={EMPTY_TEXT[activeTab]}
            {...(unreadOnly
              ? {
                  action: {
                    label: "Show all",
                    onClick: () => setUnreadOnly(false),
                  },
                }
              : {})}
          />
        ) : (
          <>
            {DATE_GROUPS.map(([group, label]) =>
              groupedNotifications[group].length > 0 ? (
                <section key={group} aria-label={label}>
                  <h3 className="m-0 px-4 pb-1 pt-4 text-xs font-semibold text-(--muted) sm:px-5">
                    {label}
                  </h3>
                  {groupedNotifications[group].map((item) => (
                    <NotificationCard
                      key={item.id}
                      notification={item}
                      onMarkRead={markAsRead}
                      onMarkUnread={markAsUnread}
                      {...(activeTab === "done"
                        ? {}
                        : { onArchive: archiveNotification })}
                      onOpen={open}
                    />
                  ))}
                </section>
              ) : null,
            )}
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

function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="flex min-h-72 flex-col items-center justify-center px-8 text-center">
      <div
        className="mb-3 flex size-14 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-(--accent)"
        aria-hidden="true"
      >
        {icon}
      </div>
      <p className="m-0 text-base font-semibold text-(--text)">{title}</p>
      <p className="mt-1 max-w-xs text-sm leading-relaxed text-(--muted)">
        {text}
      </p>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-4 cursor-pointer rounded-full border border-(--border) px-4 py-1.5 text-sm font-semibold text-(--text) transition-colors hover:bg-(--hover)"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
