import type { MouseEvent } from "react";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";

/** Returns true when a click has a modifier or non-primary button (new tab, etc.). */
export function isModifiedLinkClick(event: MouseEvent<HTMLElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

/**
 * The app's back button: a rounded square with an arrow, the shape the
 * other controls have.
 *
 * - "surface" (the default): on the page, in a page's heading.
 * - "glass": over a picture (the course page's hero on a phone), dark
 *   frosted glass so it reads on any thumbnail, as the hero's play and
 *   wishlist buttons do; slightly larger, as a touch target on an image.
 */
export function PageBackButton({
  onClick,
  href,
  variant = "surface",
  label = "Go back to the previous page",
  title = "Go back",
  className = "",
}: {
  onClick: () => void;
  href?: string;
  variant?: "surface" | "glass";
  /** What the button says to screen readers: where it leads, when known. */
  label?: string;
  title?: string;
  className?: string;
}) {
  const classes = `inline-flex shrink-0 cursor-pointer items-center justify-center rounded-xl no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${
    variant === "glass"
      ? "size-10 border-0 bg-black/40 text-white shadow-[0_4px_16px_rgb(0_0_0/0.25)] backdrop-blur-md hover:bg-black/60 focus-visible:outline-white"
      : // Most palettes do not name a card surface of their own; without
        // the fallback the button had no background on them.
        "relative tap-area size-9 self-center border border-(--border) bg-(--card-surface,var(--surface)) text-(--muted) shadow-sm hover:bg-(--hover) hover:text-(--text) focus-visible:outline-(--accent)"
  } ${className}`;

  if (href) {
    return (
      <a
        href={href}
        aria-label={label}
        title={title}
        onClick={(event) => {
          if (isModifiedLinkClick(event)) return;
          event.preventDefault();
          onClick();
        }}
        className={classes}
      >
        <ArrowLeft size={18} weight="bold" aria-hidden="true" />
      </a>
    );
  }

  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      onClick={onClick}
      className={classes}
    >
      <ArrowLeft size={18} weight="bold" aria-hidden="true" />
    </button>
  );
}
