import {
  afterItemClosed,
  beneathBackEntry,
  itemSlidAway,
  itemSlidesAway,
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
  type Ref,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { XIcon as X } from "@phosphor-icons/react/X";

import { LeaveGuard } from "../editing/LeaveGuard";
import { SlideOverFrame } from "./SlideOverPanel";
import { differInFiltersOnly } from "./useAddressFilters";
import { SPLIT_FRAME_MAX_WIDTH } from "./splitFrame";
import {
  SplitFrameGutter,
  SplitFramePane,
  useSplitFrameWidth,
} from "./SplitFramePane";
import { Drawer, DrawerContent, type DrawerDismissThen } from "./ui/drawer";
import { useMovablePanelBody } from "./useMovablePanelBody";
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
  /** Asked before unsaved typing is lost, the person chose to stay. */
  onStay?: () => void;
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
  /** With `wideList`: the item needs room too (a quiz with its questions), so
   * the panel starts wider and the list may get narrower. */
  wideItem?: boolean;
  /**
   * On a tablet, where the panel lies over the list: "narrow" is 480px wide
   * over a darkened page, "beside" is 400px with nothing dark, so other rows
   * can still be pressed. Left out, it is 560px over a darkened page.
   */
  onTablet?: "narrow" | "beside";
  /** `SidePanelHeader`, then the item, usually in a scrolling box. */
  children: ReactNode;
}

interface SidePanelContextValue {
  variant: SidePanelVariant;
  /** False while a phone's sheet is still sliding in: what is heavy to build
   * and can wait is built after that. */
  settled: boolean;
  close: () => void;
  /** Takes the item out of the address when nothing is open any more: a
   * deleted one can leave the list, and the panel, before its form is done. */
  letGo: () => void;
  /** Puts a phone's sheet up to its full height; nothing elsewhere. */
  raise: () => void;
  /** Puts it back to where it opened. */
  lower: () => void;
  step?: SidePanelStep;
  noun: string;
  leave: DrawerDismissThen;
  onStay?: () => void;
  /** Something typed here is not saved: the question comes before the panel
   * is put away, so staying keeps the typing. */
  unsavedRef: RefObject<boolean>;
  /** Who holds something unsaved: one that closes must not speak for the
   * others. */
  unsavedGuards: Set<object>;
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
/** The same with `wideItem`. */
const WIDE_ITEM_LIST_MIN_WIDTH = 592;
const WIDE_ITEM_PANEL_WIDTH = 548;

const subscribeToResize = (listener: () => void) => {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
};

function useWideListPanelMax(wideItem: boolean) {
  const viewport = useSyncExternalStore(
    subscribeToResize,
    () => window.innerWidth,
    () => 1440,
  );
  return Math.max(
    WIDE_LIST_PANEL_MIN,
    Math.min(
      wideItem ? SPLIT_FRAME_MAX_WIDTH : WIDE_LIST_PANEL_MAX,
      viewport -
        SHELL_ALLOWANCE -
        (wideItem ? WIDE_ITEM_LIST_MIN_WIDTH : WIDE_LIST_MIN_WIDTH),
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
  const { itemId, noun, onClose, step, children } = props;
  const size = useSidePanelVariant();
  const roomForWideList = useSyncExternalStore(
    subscribeToWideList,
    () => window.matchMedia(WIDE_LIST_QUERY).matches,
    () => true,
  );
  const layer =
    size === "desktop" && props.wideList && !roomForWideList ? "tablet" : size;
  // Covering nothing but a part of the list, it works as on a desktop.
  const beside = layer === "tablet" && props.onTablet === "beside";
  const variant = beside ? "desktop" : layer;
  // Stepping with the arrows can reach a row outside the screen.
  useEffect(() => {
    const frame = requestAnimationFrame(revealOpenRow);
    return () => cancelAnimationFrame(frame);
  }, [itemId]);

  // Over the page the panel has a Back entry of its own: the address changes
  // beneath it.
  const overPage = variant !== "desktop";
  const close = overPage
    ? () =>
        beneathBackEntry(() => {
          onClose();
          itemSlidAway();
        })
    : onClose;
  const steps =
    overPage && step
      ? {
          ...step,
          onPrev: () => beneathBackEntry(step.onPrev),
          onNext: () => beneathBackEntry(step.onNext),
        }
      : step;

  const latestRef = useRef(props);
  latestRef.current = props;
  const letGo = useCallback(() => {
    if (latestRef.current.itemId === null) latestRef.current.onClose();
  }, []);

  const dismissThenRef = useRef<DrawerDismissThen | null>(null);
  const unsavedRef = useRef(false);
  const [unsavedGuards] = useState(() => new Set<object>());
  const leave = useLeave(dismissThenRef, unsavedRef);
  // The phone's sheet slides away before it closes.
  const sheetCloseRef = useRef<(() => void) | null>(null);
  const sheetRaiseRef = useRef<(() => void) | null>(null);
  const raise = useCallback(() => sheetRaiseRef.current?.(), []);
  const sheetLowerRef = useRef<(() => void) | null>(null);
  const lower = useCallback(() => sheetLowerRef.current?.(), []);
  // Read by a frame as it goes: closed, or only changed for another one?
  const variantRef = useRef(variant);
  variantRef.current = variant;

  const [slidIn, setSlidIn] = useState(false);
  if (!itemId && slidIn) setSlidIn(false);

  // What the panel holds stays mounted while the frame around it changes.
  const body = useMovablePanelBody(layer, Boolean(itemId));
  // On the sheet each item arrives as a new one; elsewhere the page's own
  // keys decide.
  const [shown, setShown] = useState({ itemId, turn: 0 });
  if (shown.itemId !== itemId)
    setShown({
      itemId,
      turn: shown.turn + (variant === "phone" ? 1 : 0),
    });

  const frame = {
    ...props,
    onClose: close,
    step: steps,
    slot: body.dock,
    unsavedRef,
    dismissThenRef,
  };

  return (
    <>
      {layer === "desktop" ? (
        <DesktopPanel {...frame} />
      ) : !itemId ? null : beside ? (
        <BesidePanel {...frame} />
      ) : layer === "tablet" ? (
        <TabletPanel {...frame} />
      ) : (
        <PhonePanel
          {...frame}
          closeRef={sheetCloseRef}
          raiseRef={sheetRaiseRef}
          lowerRef={sheetLowerRef}
          variantRef={variantRef}
          onSlidIn={() => setSlidIn(true)}
        />
      )}
      {itemId &&
        body.element &&
        createPortal(
          <PanelBody
            key={shown.turn}
            itemId={itemId}
            value={{
              variant,
              settled: variant !== "phone" || slidIn,
              close:
                variant === "phone" ? () => sheetCloseRef.current?.() : close,
              letGo,
              raise,
              lower,
              step: steps,
              noun,
              leave: overPage ? leave : leaveAtOnce,
              unsavedRef,
              unsavedGuards,
              onStay: props.onStay,
            }}
          >
            {children}
          </PanelBody>,
          body.element,
        )}
    </>
  );
}

/** What each frame is given: the panel's props and where its content goes. */
type PanelFrameProps = SidePanelProps & {
  slot: Ref<HTMLDivElement>;
  unsavedRef: RefObject<boolean>;
  dismissThenRef: RefObject<DrawerDismissThen | null>;
};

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

const WRITING_BOX =
  "input, textarea, select, [contenteditable=true], .cm-editor";

/** Controls with arrow keys of their own: these never step to another item. */
const ARROW_CONTROL =
  "[role=tablist], [role=radiogroup], [role=slider], [role=toolbar], [role=grid], video, audio";

const filledSearch = (target: Element) =>
  target instanceof HTMLInputElement && target.type === "search" && target.value
    ? target
    : null;

/** On a form that keeps its typing, or asks before dropping it: Escape in one
 * of its fields closes the panel at once. */
export const escapeCloses = { "data-escape-closes": true } as const;

/**
 * Escape in a field of the panel: a filled search is emptied, any other field
 * is only left, so the next Escape closes the panel. `false` where the panel
 * should close at once.
 */
function escapeField(target: Element, body: HTMLElement) {
  if (!target.closest(WRITING_BOX) || target.closest("[data-escape-closes]"))
    return false;
  const search = filledSearch(target);
  if (search) {
    // As the browser does by itself, but not once the key is spoken for.
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(search, "");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  } else body.focus({ preventScroll: true });
  return true;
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

  // Read at the closing: a change of frame is not one.
  const takesFocusRef = useRef(takesFocus);
  takesFocusRef.current = takesFocus;
  // Read before the form's own field takes the focus as it appears.
  const [opener] = useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );
  useEffect(() => {
    const body = bodyRef.current;
    return () => {
      const active = document.activeElement;
      if (
        // Still there: React only ran the effects again (development).
        !body?.isConnected &&
        takesFocusRef.current &&
        opener instanceof HTMLElement &&
        opener.isConnected &&
        (!active || active === document.body || body?.contains(active))
      )
        opener.focus({ preventScroll: true });
    };
  }, [opener]);
  useEffect(() => {
    const body = bodyRef.current;
    const active = document.activeElement;
    // Not from someone already typing in the page's search: on a slow line
    // the panel comes late, and the rest of the words went nowhere.
    if (
      takesFocus &&
      body &&
      !body.contains(active) &&
      !active?.closest(WRITING_BOX)
    )
      body.focus({ preventScroll: true });
  }, [itemId, takesFocus]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("[role=menu], [role=listbox]")) return;
      const inPanel = Boolean(target && bodyRef.current?.contains(target));
      if (
        target?.closest(WRITING_BOX) &&
        !(event.key === "Escape" && inPanel)
      ) {
        // The page's own search beside the panel: emptied, left, then closed.
        if (
          event.key === "Escape" &&
          target instanceof HTMLInputElement &&
          target.type === "search" &&
          !target.value
        )
          target.blur();
        return;
      }
      const covered = [
        ...document.querySelectorAll(
          "dialog[open], [aria-modal=true], [role=alertdialog]",
        ),
      ].some((popup) => !popup.contains(bodyRef.current));
      if (covered) return;
      if (event.key === "Escape") close();
      else if (target?.closest(ARROW_CONTROL)) return;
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
      // A page with its own Escape (Settings) leaves it to the panel.
      data-side-panel
      className="flex min-h-0 flex-1 flex-col outline-none"
      // Taken here, before a pop-up layer over the page closes on it.
      onKeyDown={(event) => {
        const target = event.target as Element;
        const body = event.currentTarget;
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          !body.contains(target)
        )
          return;
        // A field of a menu or small window in the panel: Escape is theirs.
        const popup = target.closest(
          "[role=menu], [role=listbox], [role=dialog], [role=alertdialog]",
        );
        const theirs = Boolean(popup && body.contains(popup));
        if (theirs) {
          if (variant !== "desktop" && target.closest(WRITING_BOX))
            event.preventDefault();
        } else if (escapeField(target, body)) event.preventDefault();
      }}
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
  wideList = false,
  wideItem = false,
  slot,
  unsavedRef,
}: PanelFrameProps) {
  const open = Boolean(itemId);
  // The gutter reopens the one shown last.
  const lastIdRef = useRef<string | null>(null);
  if (itemId) lastIdRef.current = itemId;
  // The page says whether the panel is open; the gutter can change it too.
  // Following the page must not report back to it as a change of the user's.
  const followingPageRef = useRef(false);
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
    defaultWidth: wideItem ? WIDE_ITEM_PANEL_WIDTH : undefined,
    onCollapsedChange: (nowCollapsed) => {
      if (followingPageRef.current) return;
      if (nowCollapsed) {
        onClose();
        // Unsaved typing: the close is being asked about, so the panel stays
        // out for the answer.
        if (unsavedRef.current) {
          followingPageRef.current = true;
          setCollapsed(false);
          followingPageRef.current = false;
        }
      } else {
        const target = lastIdRef.current ?? reopenId;
        if (target) onReopen(target);
        else setCollapsed(true);
      }
    },
  });
  useEffect(() => {
    if (collapsed === !open) return;
    followingPageRef.current = true;
    setCollapsed(!open);
    followingPageRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows `open` only
  }, [open]);
  const wideListMax = useWideListPanelMax(wideItem);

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
          {/* Kept while a drag has it shut: unmounting would empty a form
              before anything could ask. */}
          {itemId && <div ref={slot} className="contents" />}
        </div>
      </div>
    </SplitFramePane>
  );
}

/** On a tablet, over a part of the list with nothing dark. */
function BesidePanel({ noun, slot }: PanelFrameProps) {
  return createPortal(
    <aside
      aria-label={`${capitalize(noun)} details`}
      className="fixed top-[max(12px,var(--app-inset-top))] right-[max(12px,var(--app-inset-right))] bottom-[max(12px,var(--app-inset-bottom))] z-40 flex w-100 max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[18px] border border-(--border) bg-(--card-surface,var(--surface)) duration-200 animate-in slide-in-from-right motion-reduce:animate-none"
      style={{ boxShadow: "var(--card-floating-shadow,var(--card-shadow))" }}
    >
      <div ref={slot} className="contents" />
    </aside>,
    document.body,
  );
}

function TabletPanel({
  onTablet,
  noun,
  onClose,
  slot,
  unsavedRef,
  dismissThenRef,
}: PanelFrameProps) {
  return (
    <SlideOverFrame
      label={`${capitalize(noun)} details`}
      onClose={() => {
        onClose();
        return !unsavedRef.current;
      }}
      className={
        onTablet === "narrow"
          ? "max-w-[min(30rem,calc(100vw-3rem))]"
          : "max-w-[min(35rem,calc(100vw-3rem))]"
      }
      // A light dim, no blur: the list stays readable behind the panel.
      backdropClassName="bg-black/35"
      dismissThenRef={dismissThenRef}
    >
      <div ref={slot} className="contents" />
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
  slot,
  unsavedRef,
  dismissThenRef,
  closeRef,
  raiseRef,
  lowerRef,
  variantRef,
  onSlidIn,
}: PanelFrameProps & {
  closeRef: Ref<() => void>;
  raiseRef: Ref<() => void>;
  lowerRef: Ref<() => void>;
  variantRef: RefObject<SidePanelVariant>;
  onSlidIn: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [stop, setStop] = useState<number | null>(PHONE_REST);
  // A deleted item can leave the list, and take the sheet with it, before
  // the sheet has slid away: the address still has to let go of the item.
  const closingAt = useRef<string | null>(null);
  // Left for another page: the item closes at once. After the slide it would
  // put the list's address over the page that has opened meanwhile.
  const leaving = useRef(false);
  const drawerDismissThen = useRef<DrawerDismissThen | null>(null);
  useImperativeHandle(
    dismissThenRef,
    () => (then) => {
      leaving.current = true;
      drawerDismissThen.current?.(then);
    },
    [],
  );
  const close = useCallback(() => {
    if (unsavedRef.current || leaving.current) onClose();
    else {
      closingAt.current = window.location.href;
      itemSlidesAway();
      setOpen(false);
    }
  }, [onClose, unsavedRef]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(
    () => () => {
      if (closingAt.current === window.location.href) onCloseRef.current();
      else itemSlidAway();
    },
    [],
  );
  useImperativeHandle(closeRef, () => close, [close]);
  useImperativeHandle(raiseRef, () => () => setStop(1), []);
  useImperativeHandle(lowerRef, () => () => setStop(PHONE_REST), []);
  const swipe = useSidePanelSwipe(step);
  const [openedFrom] = useState(() => document.activeElement);

  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen, eventDetails) => {
        if (nextOpen) return;
        if (unsavedRef.current) eventDetails.cancel();
        close();
      }}
      onOpenChangeComplete={(nextOpen) => {
        if (nextOpen) onSlidIn();
        if (nextOpen || leaving.current) return;
        closingAt.current = null;
        onClose();
      }}
      snapPoints={PHONE_STOPS}
      snapPoint={stop}
      onSnapPointChange={(next) => {
        if (typeof next === "number" || next === null) setStop(next);
      }}
      showSwipeHandle
      onSwipeHandleTap={() => setStop((now) => (now === 1 ? PHONE_REST : 1))}
      dismissThenRef={drawerDismissThen}
    >
      <DrawerContent
        aria-label={`${capitalize(noun)} details`}
        // A turned phone moves the content, and its focus, to another frame:
        // that is no closing, so the focus stays there.
        finalFocus={() =>
          variantRef.current === "phone" &&
          openedFrom instanceof HTMLElement &&
          // Opened by a link, nothing opened it: the page says where to go.
          openedFrom !== document.body &&
          openedFrom.isConnected
            ? openedFrom
            : false
        }
        // The part of the sheet below the screen's edge is kept empty, so
        // what sits at the panel's foot (a reply box, its buttons) shows at
        // 70% too. Read here because the drawer's own variable is not
        // inherited. Under it, room for the home bar (0 where there is none).
        className="bg-(--surface) [--side-panel-below-edge:var(--drawer-snap-point-offset,0px)] data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-2.5rem)] [&>[data-slot=drawer-content]]:pb-[calc(var(--side-panel-below-edge)+var(--app-inset-bottom))]"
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
            <div ref={slot} className="contents" />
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
      if (ref.current && !unsavedRef.current)
        ref.current(() => afterItemClosed(() => then()));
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
  onClose,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  /** What X does instead of closing the panel (a form goes back). */
  onClose?: () => void;
}) {
  const { close, step, noun } = useSidePanel();
  return (
    <div className="flex h-14 shrink-0 items-center gap-1 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-2.5">
      <button
        type="button"
        onClick={onClose ?? close}
        aria-label={onClose ? "Close" : "Close panel"}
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
  overlayClassName,
}: {
  unsaved: boolean;
  allows?: () => boolean;
  /** Other words, for something else that leaving stops: an upload. */
  title?: string;
  description?: string;
  /** When what was typed in is a pop-up above the panel. */
  overlayClassName?: string;
}) {
  const { noun, unsavedRef, unsavedGuards, onStay } = useSidePanel();
  useEffect(() => {
    if (!unsaved) return;
    const guard = {};
    unsavedGuards.add(guard);
    unsavedRef.current = true;
    return () => {
      unsavedGuards.delete(guard);
      unsavedRef.current = unsavedGuards.size > 0;
    };
  }, [unsaved, unsavedRef, unsavedGuards]);
  return (
    <LeaveGuard
      id="side-panel-unsaved"
      onStay={onStay}
      active={unsaved}
      allows={({ currentLocation, nextLocation, historyAction }) =>
        // Filtering the list beside the form leaves nothing.
        (historyAction === "REPLACE" &&
          currentLocation.pathname === nextLocation.pathname &&
          differInFiltersOnly(currentLocation.search, nextLocation.search)) ||
        Boolean(allows?.())
      }
      title={title}
      overlayClassName={overlayClassName}
      description={
        description ??
        `Your changes to this ${noun} are not saved yet. If you leave, they are lost.`
      }
    />
  );
}
