import { useId, type ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { XIcon as X } from "@phosphor-icons/react/X";
import { Drawer, DrawerContent } from "../ui/drawer";
import { IconTile } from "./IconTile";
import "./lesson-editor.css";
import {
  LESSON_EDITOR_HAIRLINE,
  LESSON_EDITOR_ICON_BUTTON,
  type TileColour,
} from "./partIdentity";
import { useEditorPhone } from "./useEditorPhone";

/**
 * A part's right panel (Content settings, This note, Quiz settings). It
 * closes fully: PartFrame takes its width to 0 and it is `inert` while
 * closed. Its content keeps the open width, so nothing reflows on the way.
 * `tile`: a small solid tile drawn before the title.
 * `sheetOnPhone`: on a phone (under 640px) it is a sheet from the bottom,
 * over the page, instead of a panel beside it (the Edit lesson page; the
 * caller keeps PartFrame's panel closed there). The sheet stays in the page
 * while closed, so what is drawn into it (settings portalled in) is kept.
 */
export function SidePanel({
  id,
  title,
  closeLabel,
  onClose,
  open,
  tile,
  sheetOnPhone = false,
  children,
}: {
  id: string;
  title: string;
  closeLabel: string;
  onClose: () => void;
  open: boolean;
  tile?: { colour: TileColour; icon: Icon };
  sheetOnPhone?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  const phone = useEditorPhone();
  if (sheetOnPhone && phone) {
    return (
      <Drawer
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        swipeDirection="down"
        showSwipeHandle
      >
        <DrawerContent
          keepMounted
          aria-labelledby={titleId}
          className="rounded-t-[22px]"
        >
          <div className="flex min-h-14 shrink-0 items-center gap-2 pt-1 pr-2 pb-2 pl-4">
            {tile ? (
              <span className="mr-0.5 inline-flex">
                <IconTile colour={tile.colour} icon={tile.icon} size="sm" />
              </span>
            ) : null}
            <h2
              id={titleId}
              className="m-0 flex-1 truncate text-base font-bold text-(--text)"
            >
              {title}
            </h2>
            <button
              type="button"
              aria-label={closeLabel}
              title={closeLabel}
              onClick={onClose}
              className={`${LESSON_EDITOR_ICON_BUTTON} max-sm:size-11`}
            >
              <X size={18} weight="bold" aria-hidden="true" />
            </button>
          </div>
          <div
            id={id}
            className="lesson-editor-chrome min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(20px,var(--app-safe-area-bottom,0px))]"
          >
            {children}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }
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
        className="lesson-editor-panel-content flex h-full w-full flex-col overflow-y-auto"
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
