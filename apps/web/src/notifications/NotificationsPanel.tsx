import type { KeyboardEvent, ReactNode, Ref } from "react";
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
  "flex size-9 cursor-pointer items-center justify-center rounded-full text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text)";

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
    unreadCount,
    markAllAsRead,
    markAsRead,
    markAsUnread,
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
      <header className="flex shrink-0 items-center gap-1 border-b border-(--border) py-3 pl-4 pr-3 sm:pl-5">
        <h2
          id="notifications-panel-title"
          className="m-0 flex flex-1 items-center gap-2 text-[17px] font-bold tracking-tight text-(--text)"
        >
          Notifications
          {unreadCount > 0 && (
            <span className="min-w-5 rounded-full bg-(--accent) px-1.5 text-center text-[11px] leading-5 font-bold text-(--on-accent,#ffffff)">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </h2>
        <label className="mr-1 flex shrink-0 cursor-pointer items-center gap-2 text-xs font-medium text-(--text-secondary)">
          <span aria-hidden="true">Unread</span>
          <ToggleSwitch
            checked={unreadOnly}
            onChange={setUnreadOnly}
            label="Show unread only"
          />
        </label>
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
      </header>

      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4"
        onKeyDown={handleKeys}
      >
        <ChatNotificationsCard show={unreadCount > 0} onNotice={setNotice} />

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
              unreadOnly ? "No unread notifications" : "You're all caught up"
            }
            text="Replies, live classes and course updates will show up here."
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
                  <h3 className="m-0 px-4 pb-2 pt-4 text-[11px] font-bold uppercase tracking-wider text-(--muted) sm:px-5">
                    {label}
                  </h3>
                  {groupedNotifications[group].map((item) => (
                    <NotificationCard
                      key={item.id}
                      notification={item}
                      onMarkRead={markAsRead}
                      onMarkUnread={markAsUnread}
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
  icon: ReactNode;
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
