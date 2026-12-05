import { useId, type ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { XIcon as X } from "@phosphor-icons/react/X";
import { IconTile } from "./IconTile";
import "./lesson-editor.css";
import {
  LESSON_EDITOR_HAIRLINE,
  LESSON_EDITOR_ICON_BUTTON,
  type TileColour,
} from "./partIdentity";

/**
 * A part's right panel (Content settings, This note, Quiz settings). It
 * closes fully: PartFrame takes its width to 0 and it is `inert` while
 * closed. Its content keeps the open width, so nothing reflows on the way.
 * `tile`: a small solid tile drawn before the title.
 */
export function SidePanel({
  id,
  title,
  closeLabel,
  onClose,
  open,
  tile,
  children,
}: {
  id: string;
  title: string;
  closeLabel: string;
  onClose: () => void;
  open: boolean;
  tile?: { colour: TileColour; icon: Icon };
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <aside
      id={id}
      aria-labelledby={titleId}
      inert={!open}
      className={`lesson-editor-chrome min-h-0 min-w-0 overflow-hidden bg-(--canvas) ${
        open ? `border-l ${LESSON_EDITOR_HAIRLINE}` : ""
      }`}
    >
      <div
        data-open={open}
        className="lesson-editor-panel-content flex h-full w-(--lesson-editor-panel-open-w) flex-col overflow-y-auto"
      >
        <div className="flex min-h-14 shrink-0 items-center gap-2 pt-3.5 pr-3.5 pb-3 pl-4.5">
          {tile ? (
            <span className="mr-0.5 inline-flex">
              <IconTile colour={tile.colour} icon={tile.icon} size="sm" />
            </span>
          ) : null}
          <h2
            id={titleId}
            className="m-0 flex-1 truncate text-sm font-bold text-(--text)"
          >
            {title}
          </h2>
          <button
            type="button"
            aria-label={closeLabel}
            title={closeLabel}
            onClick={onClose}
            className={LESSON_EDITOR_ICON_BUTTON}
          >
            <X size={16} weight="bold" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </aside>
  );
}
