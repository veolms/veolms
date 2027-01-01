import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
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
 * `main`: attributes for the scrolling main area (the course editor makes
 * it the tabpanel its part tabs control).
 * `instant`: the panel's width changes at once, without its 280 ms motion
 * (the course editor sets it except while its panel is opened or closed,
 * so another part comes in without the panel moving).
 */
export function PartFrame({
  header,
  list,
  panel,
  main: mainProps,
  instant = false,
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
  main?: HTMLAttributes<HTMLDivElement> & { id?: string };
  instant?: boolean;
  children: ReactNode;
}) {
  const width = panel ? `${panel.width}px` : "0px";
  const style = {
    "--lesson-editor-panel-w": panel?.open ? width : "0px",
  } as CSSProperties;
  // Not a <main>: the app shell has one, and every opened part keeps its
  // frame. The part's own section names it.
  const main = (
    <div {...mainProps} className="min-h-0 min-w-0 overflow-y-auto">
      {children}
    </div>
  );
  return (
    <div
      className="lesson-editor-panel-grid h-full min-h-0 bg-(--main-surface)"
      data-resizing={panel?.resizing || instant || undefined}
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
        // The cell takes the panel's width (0 closed) and clips; the panel
        // inside keeps its open width, so nothing in it reflows on the way.
        // The width is a plain style on the element that uses it (it is
        // written at every step of a drag).
        <div className="relative flex min-h-0 min-w-0 overflow-hidden">
          <div
            className="grid min-h-0 shrink-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]"
            style={{ width }}
          >
            {panel.node}
          </div>
          {panel.open ? panel.grip : null}
        </div>
      ) : (
        <div aria-hidden="true" />
      )}
    </div>
  );
}
