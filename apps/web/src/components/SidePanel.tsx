import {
  beneathBackEntry,
  scheduleActiveLayerRestoration,
} from "../navigation/useBackDismiss";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { XIcon as X } from "@phosphor-icons/react/X";

import { LeaveGuard } from "../editing/LeaveGuard";
import { useModalLayer } from "./layers/useModalLayer";
import { SlideOverFrame } from "./SlideOverPanel";
import {
  SplitFrameGutter,
  SplitFramePane,
  useSplitFrameWidth,
} from "./SplitFramePane";
import { Drawer, DrawerContent, type DrawerDismissThen } from "./ui/drawer";
import { useSidePanelSwipe } from "./useSidePanelSwipe";
import {
  useSidePanelVariant,
  type SidePanelVariant,
} from "./useSidePanelVariant";

/** Moving to the item above or below the open one in the list. */
export interface SidePanelStep {
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

export interface SidePanelProps {
  /** The open item; none while nothing is open. */
  itemId: string | null;
  /** What the item is, in lower case: "report", "task", "order". */
  noun: string;
  /** Where the width the person dragged is remembered. */
  storageKey: string;
  onClose: () => void;
  /** The desktop gutter was dragged or double-clicked open: show this item
   * again (the last one shown). */
  onReopen: (itemId: string) => void;
  /** The item the gutter opens before any has been shown; without one it
   * stays closed. */
  reopenId?: string;
  /** The page's own key for opening and closing the panel. */
  shortcut?: { label: string; aria: string };
  /** Left out for a panel with nothing to step through, such as a new item. */
  step?: SidePanelStep;
  /**
   * The list is a wide table: the panel sits beside it only from 80rem up
   * and never squeezes it under 720px. Narrower, it slides over the list.
   */
  wideList?: boolean;
  /** `SidePanelHeader`, then the item, usually in a scrolling box. */
  children: ReactNode;
}

interface SidePanelContextValue {
  variant: SidePanelVariant;
  close: () => void;
  step?: SidePanelStep;
  noun: string;
  leave: DrawerDismissThen;
  /** Something typed here is not saved: the question comes before the panel
   * is put away, so staying keeps the typing. */
  unsavedRef: RefObject<boolean>;
}

const SidePanelContext = createContext<SidePanelContextValue | null>(null);

/**
 * The panel this is drawn in. `leave` goes to another page or opens a
 * dialog: a panel that covers the page is put away first, so Back returns to
 * the list and not to a closed panel.
 */
export function useSidePanel() {
  const panel = useContext(SidePanelContext);
  if (!panel) throw new Error("useSidePanel must be used in a SidePanel.");
  return panel;
}

const WIDE_LIST_QUERY = "(min-width: 80rem)";
/** Room a wide list keeps beside the panel, and what the app's own
 * navigation takes. */
const WIDE_LIST_MIN_WIDTH = 720;
const SHELL_ALLOWANCE = 300;
const WIDE_LIST_PANEL_MIN = 340;
const WIDE_LIST_PANEL_MAX = 520;

const subscribeToResize = (listener: () => void) => {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
};

function useWideListPanelMax() {
  const viewport = useSyncExternalStore(
    subscribeToResize,
    () => window.innerWidth,
    () => 1440,
  );
  return Math.max(
    WIDE_LIST_PANEL_MIN,
    Math.min(
      WIDE_LIST_PANEL_MAX,
      viewport - SHELL_ALLOWANCE - WIDE_LIST_MIN_WIDTH,
    ),
  );
}

const subscribeToWideList = (listener: () => void) => {
  const media = window.matchMedia(WIDE_LIST_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

/**
 * An item opened from a list, the same everywhere on the site: beside the
 * list on a desktop, over the page from the right on a tablet, a sheet from
 * the bottom on a phone. Arrows (and ← →, or a sideways swipe on a phone)
 * step through the list; Escape and Back close it.
 *
 * Keep it on the page while closed: on a desktop its gutter stays at the
 * frame's edge. The page owns which item is open, normally in the address.
 */
export function SidePanel(props: SidePanelProps) {
  const size = useSidePanelVariant();
  const roomForWideList = useSyncExternalStore(
    subscribeToWideList,
    () => window.matchMedia(WIDE_LIST_QUERY).matches,
    () => true,
  );
  const variant =
    size === "desktop" && props.wideList && !roomForWideList ? "tablet" : size;
  // Read by a frame as it goes: closed, or only changed for another one?
  const variantRef = useRef(variant);
  variantRef.current = variant;
  // Stepping with the arrows can reach a row outside the screen.
  useEffect(() => {
    const frame = requestAnimationFrame(revealOpenRow);
    return () => cancelAnimationFrame(frame);
  }, [props.itemId]);
  if (variant === "desktop") return <DesktopPanel {...props} />;
  if (!props.itemId) return null;
  // Over the page the panel has a Back entry of its own: the address changes
  // beneath it.
  const { onClose, step } = props;
  const over: SidePanelProps = {
    ...props,
    onClose: () => beneathBackEntry(onClose),
    step: step && {
      ...step,
      onPrev: () => beneathBackEntry(step.onPrev),
      onNext: () => beneathBackEntry(step.onNext),
    },
  };
  return variant === "tablet" ? (
    <TabletPanel {...over} />
  ) : (
    <PhonePanel {...over} variantRef={variantRef} />
  );
}

function revealOpenRow() {
  // A list can draw its rows twice, for a table and for a phone.
  const row = [
    ...document.querySelectorAll<HTMLElement>(".item-look[data-open]"),
  ].find((element) => element.getClientRects().length > 0);
  if (!row) return;
  const { top, bottom } = row.getBoundingClientRect();
  // The page's pinned heading or tabs can lie over the first of it.
  if (top < 120 || bottom > window.innerHeight)
    row.scrollIntoView({ block: "center" });
}

/**
 * What the panel holds, with its keys: Esc closes it, ← and → step through
 * the list. They are left to a field, a menu or a pop-up over the panel that
 * has the keyboard. On a desktop, where nothing covers the page, it also
 * takes the focus when an item opens and gives it back on closing (the other
 * two layers do that themselves).
 */
function PanelBody({
  itemId,
  value,
  children,
}: {
  itemId: string;
  value: SidePanelContextValue;
  children: ReactNode;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const { variant, close, step } = value;
  const takesFocus = variant === "desktop";

  // The address changed under the panel: its Back entry goes on top again.
  useEffect(scheduleActiveLayerRestoration, [itemId]);

  useEffect(() => {
    if (!takesFocus) return undefined;
    const body = bodyRef.current;
    const opener = document.activeElement;
    return () => {
      const active = document.activeElement;
      if (
        opener instanceof HTMLElement &&
        opener.isConnected &&
        (!active || active === document.body || body?.contains(active))
      )
        opener.focus({ preventScroll: true });
    };
  }, [takesFocus]);
  useEffect(() => {
    const body = bodyRef.current;
    if (takesFocus && body && !body.contains(document.activeElement))
      body.focus({ preventScroll: true });
  }, [itemId, takesFocus]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable=true], .cm-editor, [role=menu], [role=listbox]",
        )
      )
        return;
      const covered = [
        ...document.querySelectorAll(
          "dialog[open], [aria-modal=true], [role=alertdialog]",
        ),
      ].some((popup) => !popup.contains(bodyRef.current));
      if (covered) return;
      if (event.key === "Escape") close();
      else if (event.key === "ArrowLeft" && step?.hasPrev) step.onPrev();
      else if (event.key === "ArrowRight" && step?.hasNext) step.onNext();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [close, step]);

  return (
    <div
      ref={bodyRef}
      tabIndex={-1}
      // The page's tabs leave the arrow keys pressed in here alone.
      data-arrow-keys-owner
      className="flex min-h-0 flex-1 flex-col outline-none"
    >
      <SidePanelContext value={value}>{children}</SidePanelContext>
    </div>
  );
}

/** Nothing covers the list on a desktop, so there is nothing to put away. */
const leaveAtOnce: DrawerDismissThen = (then) => then();

function DesktopPanel({
  itemId,
  noun,
  storageKey,
  onClose,
  onReopen,
  reopenId,
  shortcut,
  step,
  wideList = false,
  children,
}: SidePanelProps) {
  const open = Boolean(itemId);
  const unsavedRef = useRef(false);
  // The gutter reopens the one shown last.
  const lastIdRef = useRef<string | null>(null);
  if (itemId) lastIdRef.current = itemId;
  // The page says whether the panel is open; the gutter can change it too.
  // Following the page must not report back to it as a change of the user's.
  const followingPageRef = useRef(false);
  const followPage = (nowCollapsed: boolean) => {
    followingPageRef.current = true;
    setCollapsed(nowCollapsed);
    followingPageRef.current = false;
  };
  const {
    paneRef,
    contentRef,
    paneWidth,
    collapsed,
    setCollapsed,
    gutterProps,
  } = useSplitFrameWidth({
    storageKey,
    closedLabel: `${capitalize(noun)} panel closed`,
    defaultCollapsed: !open,
    onCollapsedChange: (nowCollapsed) => {
      if (followingPageRef.current) return;
      if (nowCollapsed) {
        // Unsaved typing: the pane stays while the question is asked, and
        // closes with the item if the person leaves.
        if (unsavedRef.current) followPage(false);
        onClose();
      } else {
        const target = lastIdRef.current ?? reopenId;
        if (target) onReopen(target);
        else setCollapsed(true);
      }
    },
  });
  useEffect(() => {
    if (collapsed === !open) return;
    followPage(!open);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows `open` only
  }, [open]);
  const wideListMax = useWideListPanelMax();

  return (
    <SplitFramePane
      aria-label={`${capitalize(noun)} details`}
      paneRef={paneRef}
      media={wideList ? WIDE_LIST_QUERY : undefined}
      width={
        wideList && paneWidth !== 0
          ? Math.min(wideListMax, Math.max(WIDE_LIST_PANEL_MIN, paneWidth))
          : paneWidth
      }
      slide
      className="flex flex-col"
    >
      <SplitFrameGutter
        aria-label={`Resize ${noun} panel`}
        aria-keyshortcuts={shortcut?.aria}
        title={
          collapsed
            ? `Open ${noun} panel · drag${shortcut ? `, double-click or ${shortcut.label}` : " or double-click"}`
            : `Resize ${noun} panel · double-click${shortcut ? ` or ${shortcut.label}` : ""} to close`
        }
        {...gutterProps}
      />
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-[inherit]">
        {/* Never narrower than the pane's minimum: while the pane slides,
            the edge clips the content instead of squeezing it. */}
        <div
          ref={contentRef}
          className="flex min-h-0 w-full min-w-75 shrink-0 flex-col"
        >
          {/* A drag past the closing point must not drop unsaved typing. */}
          {itemId && (!collapsed || unsavedRef.current) && (
            <PanelBody
              itemId={itemId}
              value={{
                variant: "desktop",
                close: onClose,
                step,
                noun,
                leave: leaveAtOnce,
                unsavedRef,
              }}
            >
              {children}
            </PanelBody>
          )}
        </div>
      </div>
    </SplitFramePane>
  );
}

function TabletPanel({
  itemId,
  noun,
  onClose,
  step,
  children,
}: SidePanelProps) {
  const panelRef = useRef<HTMLElement | null>(null);
  const unsavedRef = useRef(false);
  const dismissThenRef = useRef<DrawerDismissThen | null>(null);
  const leave = useLeave(dismissThenRef, unsavedRef);
  const dismissThen = useModalLayer(panelRef, () => {
    onClose();
    return !unsavedRef.current;
  });
  useImperativeHandle(dismissThenRef, () => dismissThen, [dismissThen]);
  return (
    <SlideOverFrame
      label={`${capitalize(noun)} details`}
      onClose={onClose}
      className="max-w-[min(560px,calc(100vw-3rem))] outline-none"
      // A light dim, no blur: the list stays readable behind the panel.
      backdropClassName="bg-black/35"
      panelRef={panelRef}
    >
      <PanelBody
        itemId={itemId!}
        value={{
          variant: "tablet",
          close: onClose,
          step,
          noun,
          leave,
          unsavedRef,
        }}
      >
        {children}
      </PanelBody>
    </SlideOverFrame>
  );
}

/** Where the phone sheet stops: over most of the list, then all the way up. */
const PHONE_REST = 0.7;
const PHONE_STOPS = [PHONE_REST, 1];

function PhonePanel({
  itemId,
  noun,
  onClose,
  step,
  children,
  variantRef,
}: SidePanelProps & { variantRef: RefObject<SidePanelVariant> }) {
  const [open, setOpen] = useState(true);
  const [stop, setStop] = useState<number | null>(PHONE_REST);
  const dismissThenRef = useRef<DrawerDismissThen | null>(null);
  const unsavedRef = useRef(false);
  const leave = useLeave(dismissThenRef, unsavedRef);
  const close = useCallback(() => {
    if (unsavedRef.current) onClose();
    else setOpen(false);
  }, [onClose]);
  const swipe = useSidePanelSwipe(step);
  const [openedFrom] = useState(() => document.activeElement);

  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen, eventDetails) => {
        if (nextOpen) return;
        // A pop-up is open over the sheet: its Escape, not the sheet's.
        if (
          eventDetails.reason === "escape-key" &&
          document.querySelector(
            "[aria-modal=true]:not([data-slot=drawer-popup])",
          )
        ) {
          eventDetails.cancel();
          eventDetails.allowPropagation();
          return;
        }
        if (unsavedRef.current) eventDetails.cancel();
        close();
      }}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      snapPoints={PHONE_STOPS}
      snapPoint={stop}
      onSnapPointChange={(next) => {
        if (typeof next === "number" || next === null) setStop(next);
      }}
      showSwipeHandle
      dismissThenRef={dismissThenRef}
    >
      <DrawerContent
        aria-label={`${capitalize(noun)} details`}
        // A turned phone moves the content, and its focus, to another frame:
        // that is no closing, so the focus stays there.
        finalFocus={() =>
          variantRef.current === "phone" &&
          openedFrom instanceof HTMLElement &&
          openedFrom.isConnected
            ? openedFrom
            : false
        }
        // The part of the sheet below the screen's edge is kept empty, so
        // what sits at the panel's foot (a reply box, its buttons) shows at
        // 70% too. Read here because the drawer's own variable is not
        // inherited.
        className="bg-(--surface) [--side-panel-below-edge:var(--drawer-snap-point-offset,0px)] data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-2.5rem)] [&>[data-slot=drawer-content]]:pb-(--side-panel-below-edge)"
        // Writing needs the room the keyboard takes.
        onFocus={(event) => {
          if (event.target.closest("textarea, input, [contenteditable=true]"))
            setStop(1);
        }}
      >
        <div
          ref={swipe.surfaceRef}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div
            key={itemId}
            className={`flex min-h-0 flex-1 flex-col ${swipe.enterClassName}`}
          >
            <PanelBody
              itemId={itemId!}
              value={{
                variant: "phone",
                close,
                step,
                noun,
                leave,
                unsavedRef,
              }}
            >
              {children}
            </PanelBody>
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function useLeave(
  ref: RefObject<DrawerDismissThen | null>,
  unsavedRef: RefObject<boolean>,
): DrawerDismissThen {
  return useCallback(
    (then) => {
      if (ref.current && !unsavedRef.current) ref.current(then);
      else then();
    },
    [ref, unsavedRef],
  );
}

const capitalize = (word: string) =>
  word.charAt(0).toUpperCase() + word.slice(1);

/** The panel header's small square buttons. 44px to a finger. */
export const sidePanelIconButtonClasses =
  "relative grid size-8 shrink-0 place-items-center rounded-lg text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) disabled:pointer-events-none disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-(--accent) pointer-coarse:size-10 pointer-coarse:after:absolute pointer-coarse:after:-inset-0.5";

/** The panel's top row: close, previous, next, what is open, its actions. */
export function SidePanelHeader({
  title,
  actions,
}: {
  title?: ReactNode;
  actions?: ReactNode;
}) {
  const { close, step, noun } = useSidePanel();
  return (
    <div className="flex h-14 shrink-0 items-center gap-1 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-2.5">
      <button
        type="button"
        onClick={close}
        aria-label="Close panel"
        title="Close (Esc)"
        className={sidePanelIconButtonClasses}
      >
        <X size={17} weight="bold" aria-hidden="true" />
      </button>
      {step && (
        <>
          <span
            className="mx-1 h-5 w-px bg-[color-mix(in_srgb,var(--text)_10%,transparent)]"
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={step.onPrev}
            disabled={!step.hasPrev}
            aria-label={`Previous ${noun}`}
            title="Previous (←)"
            className={sidePanelIconButtonClasses}
          >
            <CaretLeft size={15} weight="bold" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={step.onNext}
            disabled={!step.hasNext}
            aria-label={`Next ${noun}`}
            title="Next (→)"
            className={sidePanelIconButtonClasses}
          >
            <CaretRight size={15} weight="bold" aria-hidden="true" />
          </button>
        </>
      )}
      {title ? (
        <div className="ml-1.5 min-w-0 truncate text-xs text-(--muted)">
          {title}
        </div>
      ) : null}
      {actions ? (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

/** In a panel's form: asks before unsaved typing is lost, however the person
 * moves on (closing, the arrows, another row, Back). */
export function UnsavedPanelGuard({
  unsaved,
  allows,
  title = "Leave without saving?",
  description,
}: {
  unsaved: boolean;
  allows?: () => boolean;
  /** Other words, for something else that leaving stops: an upload. */
  title?: string;
  description?: string;
}) {
  const { noun, unsavedRef } = useSidePanel();
  useEffect(() => {
    unsavedRef.current = unsaved;
    return () => {
      unsavedRef.current = false;
    };
  }, [unsaved, unsavedRef]);
  return (
    <LeaveGuard
      id="side-panel-unsaved"
      active={unsaved}
      allows={allows}
      title={title}
      description={
        description ??
        `Your changes to this ${noun} are not saved yet. If you leave, they are lost.`
      }
    />
  );
}
