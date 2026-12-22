import {
  useCallback,
  useImperativeHandle,
  useRef,
  type ComponentPropsWithRef,
  type MouseEvent,
  type Ref,
} from "react";

import { cn } from "../../lib/utils";
import type { DrawerDismissThen } from "../ui/drawer";
import { useModalLayer } from "./useModalLayer";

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
 * It also holds the page behind still and keeps the keyboard inside
 * (useModalLayer), and with `onClose` closes on Escape, Back and a press
 * outside the card. See "Layers and edges" in apps/web/AGENTS.md. The caller
 * keeps its own portal and ARIA attributes, is on the page only while open,
 * and sets the tint, blur and entrance animation with `tone` or `className`.
 * It lies above the phone's sheets (z 180) and under the menus (z 1600).
 * A click in it goes no further than the layer: nothing that rendered the
 * pop-up takes it.
 */
export type ModalOverlayTone = "editor" | "page";

export type ModalOverlayPadding = "default" | "tight" | "roomy";

export interface ModalOverlayProps extends ComponentPropsWithRef<"div"> {
  /**
   * A shared look, or none to set it in `className`.
   * - `editor`: dark tint above the editors' panels (z 1200, fade in).
   * - `page`: dark tint over a page (fade and settle in).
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
  /**
   * Closes the modal: on Escape, the phone's Back and a press on the tint.
   * Left out while it must stay open (saving) or when the caller has its own
   * ways to close.
   */
  onClose?: () => void;
  /** Closes it, then does something else, such as opening another page. */
  dismissThenRef?: Ref<DrawerDismissThen>;
}

const toneClasses: Record<ModalOverlayTone, string> = {
  editor:
    "z-[1200] bg-black/65 backdrop-blur-xs [animation:deleteModalFadeIn_0.18s_ease-out]",
  page: "bg-black/65 backdrop-blur-xs animate-in fade-in duration-150",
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
  onClose,
  dismissThenRef,
  onMouseDown,
  onClick,
  ref,
  ...props
}: ModalOverlayProps) {
  const ownRef = useRef<HTMLDivElement | null>(null);
  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      ownRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  const dismissThen = useModalLayer(ownRef, onClose);
  useImperativeHandle(dismissThenRef, () => dismissThen, [dismissThen]);
  // Only a press that starts and ends on the tint closes it: selecting text
  // in a field and letting go outside the card does not.
  const pressedTintRef = useRef(false);

  return (
    <div
      tabIndex={-1}
      {...props}
      ref={setRef}
      onMouseDown={(event) => {
        pressedTintRef.current = event.target === event.currentTarget;
        onMouseDown?.(event);
      }}
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        event.stopPropagation();
        onClick?.(event);
        if (event.target === event.currentTarget && pressedTintRef.current)
          onClose?.();
      }}
      className={cn(
        "fixed inset-0 z-250 flex items-center justify-center outline-none",
        tone && toneClasses[tone],
        paddingClasses[padding],
        bottomBelow && bottomBelowClasses[bottomBelow],
        flushBelow && flushBelowClasses[flushBelow],
        className,
      )}
    />
  );
}
