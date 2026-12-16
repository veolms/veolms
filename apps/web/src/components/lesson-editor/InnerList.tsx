import { useId, type ReactNode } from "react";
import { XIcon as X } from "@phosphor-icons/react/X";
import { SidebarToggleIcon } from "../../shell/SidebarToggleIcon";
import "./lesson-editor.css";
import {
  LESSON_EDITOR_HAIRLINE,
  LESSON_EDITOR_ICON_BUTTON,
} from "./partIdentity";
import type { ListState } from "./useStoredLayoutState";

/**
 * A part's own list beside its main area (the lesson's quizzes, its labs):
 * open, a 60px strip, or closed (`inert`). PartFrame sets its width. The
 * items read `data-list-state` on the section to draw their strip look.
 */
export function InnerList({
  id,
  title,
  state,
  onStateChange,
  newAction,
  children,
}: {
  /** The list's id (for a control outside it); one is made when left out. */
  id?: string;
  title: string;
  state: ListState;
  onStateChange: (next: ListState) => void;
  newAction?: ReactNode;
  children: ReactNode;
}) {
  const madeId = useId();
  const listId = id ?? madeId;
  const strip = state === "strip";
  const stripLabel = strip ? "Show the list" : "Shrink the list";
  return (
    <section
      id={listId}
      aria-label={title}
      data-list-state={state}
      inert={state === "closed"}
      className={`lesson-editor-chrome min-h-0 min-w-0 overflow-hidden bg-(--canvas) ${
        state === "closed" ? "" : `border-r ${LESSON_EDITOR_HAIRLINE}`
      }`}
    >
      <div className="flex h-full w-65 flex-col gap-2.5 overflow-x-hidden overflow-y-auto px-3 pt-2.5 pb-4">
        <div className="-ml-0.5 flex h-9 shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label={stripLabel}
            title={stripLabel}
            aria-expanded={!strip}
            aria-controls={listId}
            onClick={() => onStateChange(strip ? "open" : "strip")}
            className={LESSON_EDITOR_ICON_BUTTON}
          >
            <SidebarToggleIcon
              direction={strip ? "right" : "left"}
              className="h-4.5 w-4.5"
            />
          </button>
          <h3
            className={`m-0 flex-1 truncate text-[calc(0.84rem*var(--le-scale,1))] font-bold whitespace-nowrap text-(--text) transition-opacity duration-160 motion-reduce:transition-none ${
              strip ? "pointer-events-none opacity-0" : ""
            }`}
          >
            {title}
          </h3>
          <button
            type="button"
            aria-label="Close the list"
            aria-controls={listId}
            title="Close the list"
            tabIndex={strip ? -1 : undefined}
            onClick={() => onStateChange("closed")}
            className={`${LESSON_EDITOR_ICON_BUTTON} ${
              strip ? "pointer-events-none opacity-0" : ""
            }`}
          >
            <X size={16} weight="bold" aria-hidden="true" />
          </button>
        </div>
        {newAction}
        {children}
      </div>
    </section>
  );
}
