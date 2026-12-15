import type { ComponentPropsWithRef } from "react";

import { cn } from "../../lib/utils";

/**
 * A layer that takes over the whole screen: a photo or file viewer, a
 * full-screen editor, the live class page. Its background reaches every
 * screen edge; what it shows is laid out inside it.
 *
 * It owns only that layout; see "Layers and edges" in apps/web/AGENTS.md.
 * The caller keeps its own portal, focus handling, Escape, dismissal and
 * ARIA attributes, and sets the background, z-index and animation in
 * `className`.
 */
export type FullScreenLayerLayout = "column" | "scroll";

export interface FullScreenLayerProps extends ComponentPropsWithRef<"div"> {
  /**
   * - `column` (default): a column of bars and a stage, as in a viewer or an
   *   editor; the layer itself does not scroll.
   * - `scroll`: one page that scrolls inside the layer.
   */
  layout?: FullScreenLayerLayout;
}

const layoutClasses: Record<FullScreenLayerLayout, string> = {
  column: "flex flex-col",
  scroll: "overflow-y-auto",
};

export function FullScreenLayer({
  layout = "column",
  className,
  ...props
}: FullScreenLayerProps) {
  return (
    <div
      {...props}
      className={cn("fixed inset-0", layoutClasses[layout], className)}
    />
  );
}
