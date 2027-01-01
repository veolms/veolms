import type { Icon } from "@phosphor-icons/react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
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
    : reason === "focus-out" &&
      isNoControl((event as FocusEvent).relatedTarget);

/** On such a press the panel itself, no control in it, takes the keyboard. */
const isNoControl = (target: EventTarget | null) =>
  !target || (target as Element).hasAttribute("data-side-panel");

/** Tab goes round inside the window, it does not leave it for what is behind. */
function keepTabInside(event: ReactKeyboardEvent<HTMLElement>) {
  // A menu opened from in here is drawn elsewhere: its Tab is its own.
  if (
    event.key !== "Tab" ||
    !event.currentTarget.contains(event.target as Node)
  )
    return;
  const all = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      "button, a[href], input, textarea, select, [tabindex], [contenteditable=true]",
    ),
  ].filter(
    (stop) =>
      stop.tabIndex >= 0 &&
      !(stop as HTMLButtonElement).disabled &&
      stop.getClientRects().length > 0,
  );
  // A group of radios is one stop: its chosen one, or else its first.
  const isRadio = (stop: HTMLElement): stop is HTMLInputElement =>
    stop instanceof HTMLInputElement && stop.type === "radio";
  const stops = all.filter((stop) => {
    if (!isRadio(stop)) return true;
    const group = all.filter(isRadio).filter((one) => one.name === stop.name);
    return stop === (group.find((one) => one.checked) ?? group[0]);
  });
  const [from, to] = event.shiftKey
    ? [stops[0], stops.at(-1)]
    : [stops.at(-1), stops[0]];
  // A press on its words leaves the keyboard on the window itself.
  const at = document.activeElement;
  if ((at !== from && at !== event.currentTarget) || !to) return;
  event.preventDefault();
  to.focus();
}

/**
 * Where a window that stays open is drawn: over the phone's sheet (z-180),
 * under the questions that can come over it (z-250). Menus are above both.
 */
function stayingLayer(): HTMLElement {
  const there = document.getElementById("staying-windows");
  if (there) return there;
  const layer = document.createElement("div");
  layer.id = "staying-windows";
  // The phone's sheet hides all beside it from screen readers, but leaves
  // these alone.
  layer.setAttribute("aria-live", "off");
  layer.className = "relative z-240";
  return document.body.appendChild(layer);
}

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
  busy = false,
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
  /** Something is being sent, which closing would not stop: it stays open. */
  busy?: boolean;
  anchor?: RefObject<HTMLElement | null>;
  /** A press outside does not close it: only its buttons and Escape. */
  stays?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const phone = useSidePanelVariant() === "phone";
  const [own, setOwn] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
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
  // After a press beside it the keyboard is in the panel behind: Escape still
  // puts away this window first, not the panel.
  useEffect(() => {
    if (!open || !(stays || anchor)) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const popup = target?.closest(
        "[role=menu], [role=listbox], [role=dialog], [role=alertdialog], dialog",
      );
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        // In this window, or in one over it: theirs.
        (popup && !popup.querySelector("[data-side-panel]"))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy) setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });
  const body = (
    // A press or a key in here is not one on the row behind.
    <div
      ref={bodyRef}
      data-small-window
      className="flex min-h-0 flex-col gap-3.5 overflow-y-auto overscroll-contain p-4"
      onClick={(event) => event.stopPropagation()}
    >
      <div
        // On Live a line parts the title, the content and the buttons.
        className="-mx-4 flex shrink-0 items-start gap-3 border-0 border-solid border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 [[data-small-window]:has([data-window-foot])>&:not(:has(+[data-window-foot]))]:border-b [[data-small-window]:has([data-window-foot])>&:not(:has(+[data-window-foot]))]:pb-3.5"
      >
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
        <Drawer
          open={open}
          onOpenChange={(next, details) =>
            !next && busy ? details.cancel() : setOpen(next)
          }
          showSwipeHandle
        >
          <DrawerContent
            aria-label={title}
            onKeyDown={keepTabInside}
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
        if (!next && busy) return details.cancel();
        const { event, reason } = details;
        if (
          !next &&
          stays &&
          (reason === "outside-press" || reason === "focus-out")
        )
          return details.cancel();
        // Pressed in a window that opened over this one (a date's calendar, a
        // question): that one takes the press, and Escape.
        const at =
          event instanceof FocusEvent ? event.relatedTarget : event.target;
        const over = at instanceof Element ? at.closest("[role=dialog]") : null;
        if (
          !next &&
          anchor?.current &&
          over &&
          !over.contains(anchor.current) &&
          !over.contains(bodyRef.current)
        ) {
          details.allowPropagation();
          return details.cancel();
        }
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
        portalContainer={
          stays && typeof document !== "undefined" ? stayingLayer() : undefined
        }
        anchor={anchor}
        align={anchor ? "start" : "end"}
        collisionAvoidance={anchor ? { side: "none" } : undefined}
        aria-label={title}
        onKeyDown={keepTabInside}
        className={`flex flex-col overflow-hidden border border-solid border-[color-mix(in_srgb,var(--text)_16%,transparent)]! bg-[color-mix(in_srgb,var(--text)_5%,var(--surface))]! p-0 ${anchor ? "w-(--anchor-width) max-w-none!" : "w-88 max-w-[calc(100vw-1.5rem)]!"}`}
      >
        {body}
      </PopoverContent>
    </Popover>
  );
}
