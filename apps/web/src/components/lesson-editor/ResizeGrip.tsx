import type { EdgeResizeGripProps } from "./useEdgeResize";

/**
 * The 12px grip on a right panel's left edge (useEdgeResize gives its
 * props): a short bar that lights up on hover, while dragged and when it
 * has keyboard focus. It sits over the panel's edge; the panel is
 * `relative`.
 */
export function ResizeGrip({
  resizing,
  ...props
}: EdgeResizeGripProps & { resizing: boolean }) {
  return (
    <div
      {...props}
      data-resizing={resizing || undefined}
      className="group/grip absolute inset-y-0 left-0 z-10 flex w-3 cursor-col-resize touch-none items-center justify-center outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)"
    >
      <span
        aria-hidden="true"
        className="h-9 w-1 rounded-xs bg-(--le-grip) transition-colors group-hover/grip:bg-(--accent) group-focus-visible/grip:bg-(--accent) group-data-resizing/grip:bg-(--accent) motion-reduce:transition-none"
      />
    </div>
  );
}
