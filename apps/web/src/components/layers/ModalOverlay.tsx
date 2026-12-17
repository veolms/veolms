import type { ComponentPropsWithRef } from "react";

import { cn } from "../../lib/utils";

/**
 * The full-screen layer behind a modal: it covers the whole screen (its tint
 * reaches every edge) and keeps its one child, the modal's card, inside a
 * padded box in the middle (or at the bottom on small screens).
 *
 * The padded box also keeps the card clear of the screen's insets (status
 * bar, Dynamic Island, home indicator): each side keeps its own space, or
 * the inset where that is more, so nothing changes where the screen has
 * none (desktop). A card limited by the viewport's height (`100dvh - …`)
 * also subtracts `--app-inset-top` and `--app-inset-bottom`.
 *
 * It owns only that layout, the part every hand-built modal repeated; see
 * "Layers and edges" in apps/web/AGENTS.md. The caller keeps its own
 * portal, focus handling, Escape, dismissal and ARIA attributes, and sets
 * the tint, blur, z-index and entrance animation with `tone` or `className`.
 */
export type ModalOverlayTone = "editor" | "page";

export type ModalOverlayPadding = "default" | "tight" | "roomy";

export interface ModalOverlayProps extends ComponentPropsWithRef<"div"> {
  /**
   * A shared look, or none to set it in `className`.
   * - `editor`: dark tint above the editors' panels (z 1200, fade in).
   * - `page`: dark tint over a page (z 50, fade and settle in).
   */
  tone?: ModalOverlayTone;
  /**
   * Space kept between the card and the screen's edges.
   * - `default`: 1rem.
   * - `tight`: 0.5rem, 1rem from the `sm` breakpoint.
   * - `roomy`: 0.75rem, 1.5rem from the `sm` breakpoint.
   */
  padding?: ModalOverlayPadding;
  /**
   * Below this width the card sits at the bottom of the screen instead of
   * in the middle.
   */
  bottomBelow?: "sm" | "480";
  /**
   * Below this width the card reaches the screen's sides and bottom (no
   * space around it), as a bottom sheet. The sheet's background then
   * reaches the bottom edge, so the card pads its own content by
   * `--app-inset-bottom`.
   */
  flushBelow?: "sm" | "480";
}

const toneClasses: Record<ModalOverlayTone, string> = {
  editor:
    "z-[1200] bg-black/65 backdrop-blur-xs [animation:deleteModalFadeIn_0.18s_ease-out]",
  page: "z-50 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150",
};

// Each side: max(own space, the screen's inset on that side). One `p-[…]`
// per size, so a caller's own `p-*` still replaces it as before.
const paddingClasses: Record<ModalOverlayPadding, string> = {
  default:
    "p-[max(1rem,var(--app-inset-top))_max(1rem,var(--app-inset-right))_max(1rem,var(--app-inset-bottom))_max(1rem,var(--app-inset-left))]",
  tight:
    "p-[max(0.5rem,var(--app-inset-top))_max(0.5rem,var(--app-inset-right))_max(0.5rem,var(--app-inset-bottom))_max(0.5rem,var(--app-inset-left))] sm:p-[max(1rem,var(--app-inset-top))_max(1rem,var(--app-inset-right))_max(1rem,var(--app-inset-bottom))_max(1rem,var(--app-inset-left))]",
  roomy:
    "p-[max(0.75rem,var(--app-inset-top))_max(0.75rem,var(--app-inset-right))_max(0.75rem,var(--app-inset-bottom))_max(0.75rem,var(--app-inset-left))] sm:p-[max(1.5rem,var(--app-inset-top))_max(1.5rem,var(--app-inset-right))_max(1.5rem,var(--app-inset-bottom))_max(1.5rem,var(--app-inset-left))]",
};

const bottomBelowClasses = {
  sm: "max-sm:items-end",
  "480": "max-[480px]:items-end",
} as const;

// The sheet keeps clear of the status bar at the top (a tall sheet stops
// below it); its sides and bottom reach the edges.
const flushBelowClasses = {
  sm: "max-sm:p-0 max-sm:pt-(--app-inset-top)",
  "480": "max-[480px]:p-0 max-[480px]:pt-(--app-inset-top)",
} as const;

export function ModalOverlay({
  tone,
  padding = "default",
  bottomBelow,
  flushBelow,
  className,
  ...props
}: ModalOverlayProps) {
  return (
    <div
      {...props}
      className={cn(
        "fixed inset-0 flex items-center justify-center",
        tone && toneClasses[tone],
        paddingClasses[padding],
        bottomBelow && bottomBelowClasses[bottomBelow],
        flushBelow && flushBelowClasses[flushBelow],
        className,
      )}
    />
  );
}
