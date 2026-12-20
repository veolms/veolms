import type { HTMLAttributes, MouseEvent, ReactNode } from "react";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { LESSON_EDITOR_HAIRLINE } from "./partIdentity";

/**
 * A top bar action without a fill (Back). 44 px square on a phone, where
 * only its arrow shows.
 */
export const EDITOR_QUIET_ACTION =
  "inline-flex h-8.5 shrink-0 items-center gap-1.75 rounded-lg px-3 text-sm font-semibold whitespace-nowrap text-(--text-secondary) no-underline transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-sm:h-11 max-sm:min-w-11 max-sm:justify-center max-sm:px-2.5";

/**
 * The top bar both editors share (Edit course, Edit lesson): Back on the
 * left, the title centred over the whole bar, the actions on the right.
 * From 640 px the two sides take equal room while there is space, so the
 * title sits at the bar's centre; a long title gives way and truncates. On
 * a phone the title takes the room between the two sides. Both sides'
 * actions are one size (`text-sm`), the title one step larger.
 */
export function EditorTopBar({
  back,
  heading,
  end,
  className = "",
  ...rest
}: {
  back: ReactNode;
  /** The title, centred. */
  heading: ReactNode;
  end: ReactNode;
} & HTMLAttributes<HTMLElement>) {
  return (
    <header
      {...rest}
      className={`flex h-14 shrink-0 items-center gap-2 border-b bg-(--header) pr-3 pl-2.5 sm:grid sm:grid-cols-[1fr_minmax(0,auto)_1fr] sm:gap-3 ${LESSON_EDITOR_HAIRLINE} ${className}`}
    >
      {/* The sides' text size: buttons take it from here (foundation.css
          gives a button its parent's font). */}
      <div className="flex shrink-0 items-center gap-2 text-sm">{back}</div>
      <div className="flex min-w-0 flex-1 items-center justify-center">
        {heading}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2 text-sm sm:gap-3">
        {end}
      </div>
    </header>
  );
}

/**
 * Back, as a link to the page it returns to (so it can also be opened in a
 * new tab). A plain click goes back in place (`onBack`), after `confirm`
 * says the page may be left.
 */
export function EditorBackLink({
  href,
  label,
  name,
  onBack,
  confirm,
}: {
  href: string;
  /** The words beside the arrow ("Edit course", "Lesson"). */
  label: string;
  /** Its accessible name ("Back to Edit course"). */
  name: string;
  onBack: () => void;
  /** False keeps the page (unsaved work the person chose to keep). */
  confirm?: () => boolean;
}) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    if (confirm && !confirm()) return;
    onBack();
  };
  return (
    <a
      href={href}
      aria-label={name}
      title={name}
      onClick={onClick}
      className={EDITOR_QUIET_ACTION}
    >
      <ArrowLeft size={16} weight="bold" aria-hidden="true" />
      <span className="max-sm:sr-only">{label}</span>
    </a>
  );
}
