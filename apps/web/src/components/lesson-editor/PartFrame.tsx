import type { CSSProperties, ReactNode } from "react";
import "./lesson-editor.css";
import type { ListState } from "./useStoredLayoutState";

/**
 * A part on the page: the work (its header above an optional inner list
 * and the main area) and an optional right panel. The work never closes;
 * the panel and the list change width (lesson-editor.css), and the main
 * area scrolls on its own. lesson-editor.css is imported here and by
 * every page that uses its classes.
 *
 * `panel.grip`: a ResizeGrip drawn on the open panel's left edge;
 * `panel.resizing` while it is dragged (the width then changes at once).
 */
export function PartFrame({
  header,
  list,
  panel,
  children,
}: {
  header: ReactNode;
  list?: { state: ListState; node: ReactNode };
  panel?: {
    open: boolean;
    width: number;
    node: ReactNode;
    grip?: ReactNode;
    resizing?: boolean;
  };
  children: ReactNode;
}) {
  const width = panel ? `${panel.width}px` : "0px";
  const style = {
    "--lesson-editor-panel-w": panel?.open ? width : "0px",
  } as CSSProperties;
  // The open width, for the panel's content only (it keeps that width
  // while the panel closes, so nothing inside reflows on the way).
  const panelStyle = { "--lesson-editor-panel-open-w": width } as CSSProperties;
  // Not a <main>: the app shell has one, and every opened part keeps its
  // frame. The part's own section names it.
  const main = (
    <div className="min-h-0 min-w-0 overflow-y-auto">{children}</div>
  );
  return (
    <div
      className="lesson-editor-panel-grid h-full min-h-0 bg-(--main-surface)"
      data-resizing={panel?.resizing || undefined}
      style={style}
    >
      <div className="flex min-h-0 min-w-0 flex-col">
        {header}
        {list ? (
          <div
            className="lesson-editor-list-grid min-h-0 flex-1"
            data-list-state={list.state}
          >
            {list.node}
            {main}
          </div>
        ) : (
          <div className="grid min-h-0 flex-1">{main}</div>
        )}
      </div>
      {panel ? (
        <div
          className="relative grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]"
          style={panelStyle}
        >
          {panel.node}
          {panel.open ? panel.grip : null}
        </div>
      ) : (
        <div aria-hidden="true" />
      )}
    </div>
  );
}
