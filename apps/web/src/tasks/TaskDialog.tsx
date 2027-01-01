import { XIcon as X } from "@phosphor-icons/react/X";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { ModalOverlay } from "../components/layers/ModalOverlay";
import { taskIconButtonClasses } from "./taskStyles";

/**
 * A dialog over the Tasks page: centred on a desktop, a sheet from the
 * bottom on a phone. Esc and Back close it.
 */
export function TaskDialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return createPortal(
    <ModalOverlay
      tone="page"
      // Above the chat on a phone (z-200), where a task is made from a
      // message; under the menus and pickers inside the dialog (z-220).
      className="z-210"
      bottomBelow="sm"
      flushBelow="sm"
      onClose={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-(--surface) text-(--text) shadow-[0_24px_60px_rgb(0_0_0/0.45)] max-sm:rounded-b-none"
      >
        <div className="flex items-center gap-2 px-5 pt-4 pb-2">
          <h2 className="m-0 flex-1 text-lg font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={taskIconButtonClasses}
          >
            <X size={17} weight="bold" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-2 pb-[max(1.25rem,var(--app-inset-bottom,0px))]">
          {children}
        </div>
      </div>
    </ModalOverlay>,
    document.body,
  );
}
