import type { ComponentPropsWithRef } from "react";

import { cn } from "../../lib/utils";

/**
 * A layer that takes over the whole screen: a photo or file viewer, a
 * full-screen editor, the live class page. Its background reaches every
 * screen edge; what it shows is laid out inside it.
 *
 * By default the layer pads by the screen's insets (status bar, Dynamic
 * Island, home indicator, 0 on desktop): its background still reaches
 * every edge, and everything inside stays clear of them.
 *
 * It owns only that layout; see "Layers and edges" in apps/web/AGENTS.md.
 * The caller keeps its own portal, focus handling, Escape, dismissal and
 * ARIA attributes, and sets the background, z-index and animation in
 * `className`.
 */
export type FullScreenLayerLayout = "column" | "scroll";

export type FullScreenLayerInsets = "all" | "sides" | "none";

export interface FullScreenLayerProps extends ComponentPropsWithRef<"div"> {
  /**
   * - `column` (default): a column of bars and a stage, as in a viewer or an
   *   editor; the layer itself does not scroll.
   * - `scroll`: one page that scrolls inside the layer.
   */
  layout?: FullScreenLayerLayout;
  /**
   * Which of the screen's insets the layer pads by.
   * - `all` (default): every edge.
   * - `sides`: left and right only; the content clears the top and bottom
   *   itself (its own bars use `max(own padding, inset)`).
   * - `none`: the content clears every edge itself.
   */
  insets?: FullScreenLayerInsets;
}

const insetClasses: Record<FullScreenLayerInsets, string> = {
  all: "pt-(--app-inset-top) pr-(--app-inset-right) pb-(--app-inset-bottom) pl-(--app-inset-left)",
  sides: "pr-(--app-inset-right) pl-(--app-inset-left)",
  none: "",
};

const layoutClasses: Record<FullScreenLayerLayout, string> = {
  column: "flex flex-col",
  scroll: "overflow-y-auto",
};

export function FullScreenLayer({
  layout = "column",
  insets = "all",
  className,
  ...props
}: FullScreenLayerProps) {
  return (
    <div
      {...props}
      className={cn(
        "fixed inset-0",
        layoutClasses[layout],
        insetClasses[insets],
        className,
      )}
    />
  );
}
