import { useId, type ReactNode } from "react";
import { XIcon as X } from "@phosphor-icons/react/X";
import { LESSON_EDITOR_ICON_BUTTON } from "../../../components/lesson-editor/partIdentity";
import { Drawer, DrawerContent } from "../../../components/ui/drawer";

/**
 * A sheet from the bottom with a title and a 44px Close button, as the
 * Edit lesson page's "Quiz settings" sheet is drawn. Its rows scroll when
 * they do not fit.
 */
export function PhoneSheet({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      swipeDirection="down"
      showSwipeHandle
    >
      <DrawerContent aria-labelledby={titleId} className="rounded-t-[22px]">
        <div className="flex min-h-14 shrink-0 items-center gap-2 pt-1 pr-2 pb-2 pl-4">
          <h2
            id={titleId}
            className="m-0 flex-1 truncate text-base font-bold text-(--text)"
          >
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            title="Close"
            onClick={() => onOpenChange(false)}
            className={`${LESSON_EDITOR_ICON_BUTTON} size-11!`}
          >
            <X size={18} weight="bold" aria-hidden="true" />
          </button>
        </div>
        <div className="lesson-editor-chrome grid min-h-0 flex-1 content-start gap-1 overflow-y-auto overscroll-contain px-2 pb-[max(20px,var(--app-safe-area-bottom,0px))]">
          {children}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
