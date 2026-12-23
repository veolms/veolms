import { useState } from "react";
import type { Icon } from "@phosphor-icons/react";
import { AtIcon as At } from "@phosphor-icons/react/At";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { ChatTeardropTextIcon as ChatTeardropText } from "@phosphor-icons/react/ChatTeardropText";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { ExamIcon as Exam } from "@phosphor-icons/react/Exam";
import { FireIcon as Fire } from "@phosphor-icons/react/Fire";
import { LifebuoyIcon as Lifebuoy } from "@phosphor-icons/react/Lifebuoy";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { ShieldCheckIcon as ShieldCheck } from "@phosphor-icons/react/ShieldCheck";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { TrophyIcon as Trophy } from "@phosphor-icons/react/Trophy";
import { WalletIcon as Wallet } from "@phosphor-icons/react/Wallet";
import type { NotificationItem, NotificationTone } from "./notificationsData";
import { useBackDismiss } from "../navigation/useBackDismiss";

export interface NotificationCardProps {
  notification: NotificationItem;
  onMarkRead: (id: string) => void;
  onMarkUnread: (id: string) => void;
  onDelete: (id: string) => void;
  onOpen?: (destination: string) => void;
}

/* One hue per kind; the ink is mixed with the text colour, so it stays
   readable on every palette, light and dark. */
const TONE_CLASSES: Record<NotificationTone, string> = {
  people: "[--tone:#22c55e]",
  mention: "[--tone:#a855f7]",
  live: "[--tone:#f43f5e]",
  learn: "[--tone:#3b82f6]",
  win: "[--tone:#eab308]",
  money: "[--tone:#0ea5e9]",
  quiet: "[--tone:#94a3b8]",
};

const ICONS: Record<NotificationItem["iconType"], Icon> = {
  at: At,
  calendar: CalendarBlank,
  lifebuoy: Lifebuoy,
  tasks: ListChecks,
  exam: Exam,
  trophy: Trophy,
  fire: Fire,
  book: BookOpen,
  wallet: Wallet,
  chat: ChatTeardropText,
  shield: ShieldCheck,
};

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
      sizes="72px"
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="mt-1 aspect-video w-16 shrink-0 rounded-md bg-(--surface-strong) object-cover sm:w-18"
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
  const TypeIcon = ICONS[notification.iconType];

  useBackDismiss({ open: menuOpen, onDismiss: () => setMenuOpen(false) });

  const run = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };
  const toggleRead = () =>
    notification.isRead
      ? onMarkUnread(notification.id)
      : onMarkRead(notification.id);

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
      data-open={menuOpen || undefined}
      aria-label={`${notification.isRead ? "" : "Unread. "}${notification.title}. ${notification.fullTimestamp}`}
      className={`group relative flex items-start gap-3 rounded-xl py-3 pr-3 pl-4 outline-none hover:bg-(--hover) focus-visible:bg-(--hover) data-open:bg-(--hover) sm:pr-4 ${menuOpen ? "z-30" : ""}`}
    >
      {!notification.isRead && (
        <span
          // Level with the middle of the icon (row padding 12px + half of 36px).
          className="absolute top-7.5 left-1 size-2 -translate-y-1/2 rounded-full bg-(--accent)"
          aria-hidden="true"
        />
      )}

      <div
        className={`flex size-9 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--tone)_16%,transparent)] text-[color-mix(in_srgb,var(--tone)_60%,var(--text))] ${TONE_CLASSES[notification.tone]}`}
        aria-hidden="true"
      >
        <TypeIcon size={19} weight="duotone" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <h4
            className={`m-0 min-w-0 flex-1 text-sm leading-5 text-(--text) ${
              notification.isRead ? "font-medium" : "font-bold"
            }`}
          >
            {/* Opens its page and marks it read; with no page, only marks it. */}
            {!notification.isRead || notification.actionUrl ? (
              <button
                type="button"
                onClick={() => {
                  if (!notification.isRead) onMarkRead(notification.id);
                  if (notification.actionUrl) onOpen?.(notification.actionUrl);
                }}
                className="line-clamp-2 cursor-pointer text-left after:absolute after:inset-0 after:content-['']"
              >
                {notification.title}
              </button>
            ) : (
              <span className="line-clamp-2">{notification.title}</span>
            )}
          </h4>

          {/* The time, on the title's line. With a mouse the dots take its
              place on hover, focus or while open; on touch both show. */}
          <div className="relative z-10 flex h-5 shrink-0 items-center justify-end">
            <time
              className={`text-xs whitespace-nowrap tabular-nums [@media(hover:hover)]:group-hover:invisible [@media(hover:hover)]:group-focus-within:invisible [@media(hover:hover)]:group-data-open:invisible ${
                notification.isRead
                  ? "text-(--muted)"
                  : "font-semibold text-(--accent-ink)"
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
              // 32px to see, 44px to tap.
              className="relative -mr-2 inline-flex size-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--muted) after:absolute after:-inset-1.5 after:content-[''] hover:text-(--text) [@media(hover:hover)]:absolute [@media(hover:hover)]:right-0 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-data-open:opacity-100"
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
        </div>

        {/* The text, with the picture at one right edge in every row. */}
        <div className="mt-0.5 flex items-start gap-3">
          <p className="m-0 line-clamp-2 min-w-0 flex-1 text-[13px] leading-[1.4] text-(--text-secondary)">
            {notification.body}
          </p>
          {notification.thumbnail && (
            <NotificationThumbnail thumbnail={notification.thumbnail} />
          )}
        </div>
      </div>
    </article>
  );
}
