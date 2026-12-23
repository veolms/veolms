import { useState } from "react";
import { AtIcon as At } from "@phosphor-icons/react/At";
import { BellIcon as Bell } from "@phosphor-icons/react/Bell";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { ChatTeardropTextIcon as ChatTeardropText } from "@phosphor-icons/react/ChatTeardropText";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ClipboardTextIcon as ClipboardText } from "@phosphor-icons/react/ClipboardText";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { GraduationCapIcon as GraduationCap } from "@phosphor-icons/react/GraduationCap";
import { ShieldCheckIcon as ShieldCheck } from "@phosphor-icons/react/ShieldCheck";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { TrophyIcon as Trophy } from "@phosphor-icons/react/Trophy";
import { WalletIcon as Wallet } from "@phosphor-icons/react/Wallet";
import type { NotificationItem } from "./notificationsData";
import { useBackDismiss } from "../navigation/useBackDismiss";

export interface NotificationCardProps {
  notification: NotificationItem;
  onMarkRead: (id: string) => void;
  onMarkUnread: (id: string) => void;
  onDelete: (id: string) => void;
  onOpen?: (destination: string) => void;
}

function NotificationIcon({ type }: { type: NotificationItem["iconType"] }) {
  switch (type) {
    case "graduation":
      return <GraduationCap size={18} weight="duotone" />;
    case "chat":
      return <ChatTeardropText size={18} weight="duotone" />;
    case "clipboard":
      return <ClipboardText size={18} weight="duotone" />;
    case "calendar":
      return <CalendarBlank size={18} weight="duotone" />;
    case "at":
      return <At size={18} weight="duotone" />;
    case "book":
      return <BookOpen size={18} weight="duotone" />;
    case "bell":
      return <Bell size={18} weight="duotone" />;
    case "trophy":
      return <Trophy size={18} weight="duotone" />;
    case "wallet":
      return <Wallet size={18} weight="duotone" />;
    case "shield":
      return <ShieldCheck size={18} weight="duotone" />;
  }
}

/** The course or workshop picture on the right, like a video thumbnail. */
function NotificationThumbnail({
  thumbnail,
}: {
  thumbnail: NonNullable<NotificationItem["thumbnail"]>;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      src={thumbnail.src}
      srcSet={thumbnail.srcSet}
      sizes="96px"
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="aspect-video w-16 shrink-0 rounded-md bg-(--surface-strong) object-cover sm:w-24"
    />
  );
}

export function NotificationCard({
  notification,
  onMarkRead,
  onMarkUnread,
  onDelete,
  onOpen,
}: NotificationCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  useBackDismiss({ open: menuOpen, onDismiss: () => setMenuOpen(false) });

  const run = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };
  const toggleRead = () =>
    notification.isRead
      ? onMarkUnread(notification.id)
      : onMarkRead(notification.id);

  // Opens its page and marks it read; with no page, only marks it.
  const open = () => {
    if (!notification.isRead) onMarkRead(notification.id);
    if (notification.actionUrl) onOpen?.(notification.actionUrl);
  };

  const menuItem =
    "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-(--text) hover:bg-(--hover) cursor-pointer";

  return (
    // The title's button is stretched over the row, so a click anywhere opens
    // it; the menu sits above that. The row with an open menu is lifted over
    // the rows below it.
    <article
      id={notification.id}
      tabIndex={0}
      data-read={notification.isRead}
      onKeyDown={(event) => {
        // The row itself has the keyboard (Tab, J or K), not a button in it.
        if (event.key !== "Enter" || event.target !== event.currentTarget)
          return;
        event.preventDefault();
        open();
      }}
      aria-label={`${notification.isRead ? "" : "Unread. "}${notification.title}. ${notification.fullTimestamp}`}
      className={`group relative flex items-start gap-3 border-b border-[color-mix(in_srgb,var(--text)_7%,transparent)] py-3.5 pl-4 pr-2 outline-none hover:bg-(--hover) focus-visible:bg-(--hover) sm:pl-5 ${menuOpen ? "z-30" : ""}`}
    >
      {!notification.isRead && (
        <span
          // Level with the middle of the icon (row padding 14px + half of 36px).
          className="absolute left-1.5 top-8 size-2 -translate-y-1/2 rounded-full bg-(--accent) sm:left-2"
          aria-hidden="true"
        />
      )}

      <div
        className="flex size-9 shrink-0 items-center justify-center rounded-full"
        style={{
          backgroundColor: notification.iconColor,
          color: notification.iconTextColor,
        }}
        aria-hidden="true"
      >
        <NotificationIcon type={notification.iconType} />
      </div>

      <div className="min-w-0 flex-1">
        <h4
          className={`m-0 text-sm leading-snug ${
            notification.isRead
              ? "font-medium text-(--text)"
              : "font-semibold text-(--text)"
          }`}
        >
          {!notification.isRead || notification.actionUrl ? (
            <button
              type="button"
              onClick={open}
              className="cursor-pointer text-left after:absolute after:inset-0 after:content-['']"
            >
              {notification.title}
            </button>
          ) : (
            notification.title
          )}
        </h4>
        <p className="m-0 mt-0.5 line-clamp-2 text-[13px] leading-snug text-(--text-secondary)">
          {notification.body}
        </p>{" "}
      </div>

      {notification.thumbnail && (
        <NotificationThumbnail thumbnail={notification.thumbnail} />
      )}

      {/* Time at the top right, the menu under it, as LinkedIn does. */}
      <div
        className="relative z-10 flex shrink-0 flex-col items-end gap-0.5"
        onKeyDown={(event) => {
          // Escape closes this menu only, not the panel around it.
          if (event.key !== "Escape" || !menuOpen) return;
          event.preventDefault();
          setMenuOpen(false);
          event.currentTarget
            .querySelector<HTMLElement>("[aria-expanded]")
            ?.focus();
        }}
      >
        <time
          className={`whitespace-nowrap pr-2 pt-0.5 text-xs ${
            notification.isRead
              ? "text-(--text-secondary)"
              : "font-semibold text-(--accent-ink,var(--accent))"
          }`}
          title={notification.fullTimestamp}
        >
          {notification.timestamp}
        </time>
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-label={`Options for: ${notification.title}`}
          aria-expanded={menuOpen}
          className={`flex size-8 cursor-pointer items-center justify-center rounded-full text-(--muted) transition hover:bg-(--surface-strong) hover:text-(--text) ${
            menuOpen
              ? "opacity-100"
              : "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"
          }`}
        >
          <DotsThreeVertical size={18} weight="bold" />
        </button>
        {menuOpen && (
          <>
            <div
              className="fixed inset-0 z-20"
              onClick={() => setMenuOpen(false)}
            />
            <div
              role="menu"
              className="absolute right-0 top-full z-30 mt-1 min-w-48 rounded-xl border border-(--border) bg-(--card-surface) p-1.5 shadow-xl animate-in fade-in zoom-in-95 duration-100"
            >
              <button
                type="button"
                role="menuitem"
                onClick={run(toggleRead)}
                className={menuItem}
              >
                {notification.isRead ? (
                  <EnvelopeSimple size={16} />
                ) : (
                  <Check size={16} />
                )}
                {notification.isRead ? "Mark as unread" : "Mark as read"}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={run(() => onDelete(notification.id))}
                className={`${menuItem} text-(--danger)!`}
              >
                <Trash size={16} />
                Delete
              </button>
            </div>
          </>
        )}
      </div>
    </article>
  );
}
