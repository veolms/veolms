import type { ComponentPropsWithRef } from "react";

import { cn } from "../../lib/utils";

/**
 * The full-screen layer behind a modal: it covers the whole screen (its tint
 * reaches every edge) and keeps its one child, the modal's card, inside a
 * padded box in the middle (or at the bottom on small screens).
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
   * space around it), as a bottom sheet.
   */
  flushBelow?: "sm" | "480";
}

const toneClasses: Record<ModalOverlayTone, string> = {
  editor:
    "z-[1200] bg-black/65 backdrop-blur-xs [animation:deleteModalFadeIn_0.18s_ease-out]",
  page: "z-50 bg-black/65 backdrop-blur-xs animate-in fade-in duration-150",
};

const paddingClasses: Record<ModalOverlayPadding, string> = {
  default: "p-4",
  tight: "p-2 sm:p-4",
  roomy: "p-3 sm:p-6",
};

const bottomBelowClasses = {
  sm: "max-sm:items-end",
  "480": "max-[480px]:items-end",
} as const;

const flushBelowClasses = {
  sm: "max-sm:p-0",
  "480": "max-[480px]:p-0",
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
