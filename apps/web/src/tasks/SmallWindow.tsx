import type { Icon } from "@phosphor-icons/react";
import {
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";

import { Drawer, DrawerContent, DrawerTitle } from "../components/ui/drawer";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { taskCircleClasses } from "./taskStyles";

const onEmptySpace = ({ reason, event }: { reason: string; event: Event }) =>
  reason === "outside-press"
    ? !(event.target as Element | null)?.closest?.(
        "button, a, input, textarea, [role=menuitem]",
      )
    : reason === "focus-out" && !(event as FocusEvent).relatedTarget;

/**
 * A small window (Forward, Edit, Delete): a round icon, a title and one line,
 * then the rest. With an `anchor` it stands under that, as wide, inside the
 * open task on every screen; without, it sits at its button, and on a phone is
 * a sheet from the bottom.
 */
export function SmallWindow({
  trigger,
  open: openProp,
  onOpenChange,
  icon: WindowIcon,
  title,
  line,
  danger = false,
  anchor,
  stays = false,
  children,
}: {
  trigger: ReactElement;
  /** Left out: the button opens it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  icon: Icon;
  title: string;
  line: string;
  danger?: boolean;
  anchor?: RefObject<HTMLElement | null>;
  /** A press outside does not close it: only its buttons and Escape. */
  stays?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const phone = useSidePanelVariant() === "phone";
  const [own, setOwn] = useState(false);
  const open = openProp ?? own;
  // A trigger marked `aria-disabled` rests: it does not open the window.
  const resting = Boolean(
    (trigger.props as { "aria-disabled"?: boolean })["aria-disabled"],
  );
  const setOpen = (next: boolean) => {
    if (next && resting) return;
    setOwn(next);
    onOpenChange?.(next);
  };
  const body = (
    // A press or a key in here is not one on the row behind.
    <div
      className="flex min-h-0 flex-col gap-3.5 overflow-y-auto overscroll-contain p-4"
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex shrink-0 items-start gap-3">
        <span
          aria-hidden="true"
          className={`grid size-10 shrink-0 place-items-center rounded-full ${taskCircleClasses} ${danger ? "text-rose-500" : "text-(--muted)"}`}
        >
          <WindowIcon size={19} />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-bold text-(--text)">{title}</span>
          <span className="block text-xs/5 text-(--muted)">{line}</span>
        </span>
      </div>
      {children(() => setOpen(false))}
    </div>
  );

  if (phone && !anchor)
    return (
      <>
        <span
          className="contents"
          onClick={(event) => {
            event.stopPropagation();
            setOpen(true);
          }}
        >
          {trigger}
        </span>
        <Drawer open={open} onOpenChange={setOpen} showSwipeHandle>
          <DrawerContent
            aria-label={title}
            className="bg-(--surface) data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-2.5rem)]"
          >
            <DrawerTitle className="sr-only">{title}</DrawerTitle>
            <div className="flex min-h-0 flex-col pb-(--app-inset-bottom)">
              {body}
            </div>
          </DrawerContent>
        </Drawer>
      </>
    );

  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        // A press on empty space also moves the focus away.
        if (
          stays &&
          !next &&
          (details.reason === "outside-press" || details.reason === "focus-out")
        )
          return;
        // Inside the open task a press on empty space keeps the window: only
        // another control (a row, a menu) closes it.
        if (!next && anchor && onEmptySpace(details)) return;
        setOpen(next);
      }}
    >
      <PopoverTrigger
        render={trigger}
        onClick={(event) => event.stopPropagation()}
      />
      <PopoverContent
        anchor={anchor}
        align={anchor ? "start" : "end"}
        collisionAvoidance={anchor ? { side: "none" } : undefined}
        aria-label={title}
        className={`flex flex-col overflow-hidden border border-solid border-[color-mix(in_srgb,var(--text)_16%,transparent)]! bg-[color-mix(in_srgb,var(--text)_5%,var(--surface))]! p-0 ${anchor ? "w-(--anchor-width) max-w-none!" : "w-88 max-w-[calc(100vw-1.5rem)]!"}`}
      >
        {body}
      </PopoverContent>
    </Popover>
  );
}
