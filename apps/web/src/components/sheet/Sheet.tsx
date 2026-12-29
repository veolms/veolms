import * as React from "react";
import { createPortal, flushSync } from "react-dom";

import { cn } from "../../lib/utils";
import type { SheetFocus, SheetHandle } from "./sheetController";
import type { SheetAxis } from "./sheetMotion";
import { controllerOf, useSheet } from "./useSheet";
import "./sheet.css";

/*
 * The app's own bottom sheet and side drawer, with no library under them. A
 * closed sheet is an inert shell in `body`, hidden or, with `keepDrawn`,
 * parked at the screen's edge too faint to see; `sheetController.ts` shows
 * it, moves it, gives it focus and its Back entry without React, and
 * `sheetMotion.ts` is the motion and the touch. It looks like
 * `ui/drawer.tsx` at rest and carries the same `data-slot` and `data-*`
 * names. Used by the Lessons sheet.
 */

export type { SheetHandle, SheetOpenOptions } from "./sheetController";
export { useSheet } from "./useSheet";

type SheetContextValue = {
  controller: ReturnType<typeof controllerOf>;
  /** The `open` prop. */
  wanted: boolean;
  modal: boolean;
  showSwipeHandle: boolean;
  swipeHandleClassName?: string;
  axis: SheetAxis;
  snapPoints?: readonly (number | string)[];
  /** The snap point the sheet rests at. */
  snapPoint?: number;
  titleId: string;
  descriptionId: string;
};

const SheetContext = React.createContext<SheetContextValue | null>(null);

function useSheetContext() {
  const context = React.useContext(SheetContext);
  if (!context) throw new Error("This must be used within a Sheet.");
  return context;
}

const numbers = (points: readonly (number | string)[] | undefined) =>
  points?.filter((point): point is number => typeof point === "number");

function Sheet({
  sheet: given,
  modal = true,
  showSwipeHandle = false,
  swipeHandleClassName,
  open,
  onOpenChange,
  onOpenChangeComplete,
  swipeDirection = "down",
  snapPoints,
  snapPoint: snapPointProp,
  onSnapPointChange,
  children,
}: {
  /** From `useSheet`, for an owner that opens it in the tap. */
  sheet?: SheetHandle;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  modal?: boolean;
  showSwipeHandle?: boolean;
  swipeHandleClassName?: string;
  swipeDirection?: "down" | "right";
  /** Where a bottom sheet rests: shares of the screen's height up to 1, or px. */
  snapPoints?: readonly (number | string)[];
  snapPoint?: number | string | null;
  onSnapPointChange?: (snapPoint: number) => void;
  children?: React.ReactNode;
}) {
  const own = useSheet();
  const controller = controllerOf(given ?? own);
  const axis: SheetAxis = swipeDirection === "right" ? "x" : "y";
  // Committed with the owner's change, so a render knows what it answers.
  const [answer, setAnswer] = React.useState(() => controller.answerNow());
  const [ownSnapPoint, setOwnSnapPoint] = React.useState<number>();
  const snapPoint =
    typeof snapPointProp === "number"
      ? snapPointProp
      : (ownSnapPoint ?? numbers(snapPoints)?.[0]);
  const id = React.useId();

  // The content's own effects have run by now, so the shell is attached. Never
  // told while rendering: a render in a transition may be far from done, or
  // never be.
  React.useLayoutEffect(() => {
    controller.setRoot({
      modal,
      axis,
      openChange: (next) => onOpenChange?.(next),
      openComplete: (next) => {
        if (!next) setOwnSnapPoint(undefined);
        onOpenChangeComplete?.(next);
      },
      selectSnapPoint: (next) => {
        setOwnSnapPoint(next);
        onSnapPointChange?.(next);
      },
      setAnswer,
    });
    controller.snapPoints(numbers(snapPoints), snapPoint);
    controller.command(open, answer);
  });

  return (
    <SheetContext.Provider
      value={{
        controller,
        wanted: Boolean(open),
        modal,
        showSwipeHandle,
        swipeHandleClassName,
        axis,
        snapPoints,
        snapPoint,
        titleId: `sheet-title${id}`,
        descriptionId: `sheet-description${id}`,
      }}
    >
      {children}
    </SheetContext.Provider>
  );
}

const never = () => () => {};
const yes = () => true;
const no = () => false;
/** Pages are prerendered: a portal is drawn after hydration only. */
const useHydrated = () => React.useSyncExternalStore(never, yes, no);

/**
 * Shown and hidden at once. Reduced motion gives every element a transition
 * of 0.01ms (foundation.css), and one of `visibility` leaves the sheet hidden,
 * and so without the focus, for some frames after it was shown.
 */
const AT_ONCE_CLASS = "transition-none";

/** A closed sheet may stay drawn: nothing in it goes on moving unseen. */
const STILL_CLASS = "[&[inert]_*]:[animation-play-state:paused]";

/** Only the controller changes these, so React must never write them again. */
const CLOSED_LAYER: React.CSSProperties = { visibility: "hidden" };
const CLOSED_OVERLAY: React.CSSProperties = { pointerEvents: "none" };

type SheetContentProps = Omit<React.ComponentProps<"div">, "ref"> & {
  ref?: React.Ref<HTMLDivElement>;
  /**
   * Keeps what the sheet holds in the page while it is closed, so that
   * opening it does not build it first.
   */
  keepMounted?: boolean;
  /**
   * With `keepMounted`, for a bottom sheet that is slow to draw: keeps it
   * drawn while it is closed, at the cost of the graphics memory it takes.
   */
  keepDrawn?: boolean;
  initialFocus?: SheetFocus;
  finalFocus?: SheetFocus;
  /** Runs when the closed sheet is about to show (a finger down, or a tap). */
  onPrepare?: () => void;
  viewportClassName?: string;
  viewportStyle?: React.CSSProperties;
};

function SheetContent(props: SheetContentProps) {
  return useHydrated() ? <SheetShell {...props} /> : null;
}

function SheetShell({
  className,
  children,
  keepMounted = false,
  keepDrawn = false,
  initialFocus,
  finalFocus,
  onPrepare,
  ref,
  viewportClassName,
  viewportStyle,
  onKeyDown,
  ...props
}: SheetContentProps) {
  const {
    controller,
    wanted,
    modal,
    showSwipeHandle,
    swipeHandleClassName,
    axis,
    snapPoints,
    snapPoint,
    titleId,
    descriptionId,
  } = useSheetContext();
  const layerRef = React.useRef<HTMLDivElement>(null);
  const overlayRef = React.useRef<HTMLDivElement>(null);
  const viewportRef = React.useRef<HTMLDivElement>(null);
  const popupRef = React.useRef<HTMLDivElement | null>(null);

  // Built by the render that opens it, or at once when a finger asks.
  const [built, setBuilt] = React.useState(false);
  if (wanted && !built) setBuilt(true);
  const shown = keepMounted || wanted || built;

  // Only what is in the page by now: a tap while React still builds the
  // content in a transition would find an empty sheet and not build it.
  React.useLayoutEffect(() =>
    controller.setContent({
      shown,
      keepMounted,
      keepDrawn,
      build: () => flushSync(() => setBuilt(true)),
      unbuild: () => setBuilt(false),
      prepare: onPrepare,
      initialFocus,
      finalFocus,
    }),
  );

  React.useLayoutEffect(
    () =>
      controller.attach({
        layer: layerRef.current!,
        overlay: overlayRef.current,
        viewport: viewportRef.current!,
        popup: popupRef.current!,
      }),
    [controller, modal],
  );

  const setRefs = React.useCallback(
    (element: HTMLDivElement | null) => {
      popupRef.current = element;
      if (typeof ref === "function") ref(element);
      else if (ref) ref.current = element;
    },
    [ref],
  );

  return createPortal(
    <div
      ref={layerRef}
      data-slot="drawer-portal"
      data-sheet-layer=""
      className={`${AT_ONCE_CLASS} ${STILL_CLASS}`}
      style={CLOSED_LAYER}
    >
      {modal && (
        <div
          ref={overlayRef}
          role="presentation"
          data-slot="drawer-overlay"
          data-snap-points={snapPoints ? "" : undefined}
          className={cn(
            "fixed inset-0 z-180 min-h-dvh bg-black/60 opacity-0 will-change-[opacity] select-none supports-[-webkit-touch-callout:none]:absolute",
            AT_ONCE_CLASS,
          )}
          style={CLOSED_OVERLAY}
        />
      )}
      <div
        ref={viewportRef}
        role="presentation"
        data-slot="drawer-viewport"
        data-modal={modal}
        className={cn(
          "pointer-events-none fixed inset-0 z-180 select-none",
          AT_ONCE_CLASS,
          viewportClassName,
        )}
        style={viewportStyle}
      >
        <div
          ref={setRefs}
          role="dialog"
          tabIndex={-1}
          aria-labelledby={props["aria-label"] ? undefined : titleId}
          aria-describedby={descriptionId}
          data-slot="drawer-popup"
          data-swipe-axis={axis}
          data-swipe-direction={axis === "y" ? "down" : "right"}
          data-snap-points={snapPoints ? "" : undefined}
          data-expanded={snapPoints && snapPoint === 1 ? "" : undefined}
          className={cn(
            // Base. `translate` is for a control inside the sheet that drags
            // it (useLessonDrawerHeroControl): it adds to the `transform`
            // the sheet is moved by. Its opacity changes only when it is
            // parked; undeclared, that change would draw it again.
            "group/drawer-popup pointer-events-auto fixed z-180 m-(--drawer-inset,0px) flex h-(--drawer-content-height) max-h-(--drawer-content-max-height,none) min-h-0 w-(--drawer-content-width,auto) [translate:0_var(--drawer-swipe-movement-y,0px)] flex-col border-(--border) bg-(--surface) text-sm text-(--text) will-change-[transform,opacity] outline-none select-none data-[swipe-direction=down]:rounded-t-xl data-[swipe-direction=down]:border-t data-[swipe-direction=right]:rounded-l-xl data-[swipe-direction=right]:border-l",
            // Bleed.
            "after:pointer-events-none after:absolute after:bg-(--drawer-bleed-background,var(--surface)) data-[swipe-axis=x]:after:inset-y-0 data-[swipe-axis=x]:after:w-(--bleed) data-[swipe-axis=y]:after:inset-x-0 data-[swipe-axis=y]:after:h-(--bleed) data-[swipe-direction=down]:after:top-full data-[swipe-direction=right]:after:left-full",
            // Sizing.
            "[--bleed:3rem] [--drawer-content-height:auto] data-[swipe-axis=x]:[--drawer-content-width:75%] data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-6rem)] data-[swipe-axis=y]:data-snap-points:[--drawer-content-height:100dvh] data-[swipe-axis=x]:sm:[--drawer-content-width:24rem]",
            // Full width: its content keeps clear of the cutout on an iPhone
            // held sideways (0 elsewhere). A transparent side border its
            // background paints under, so each sheet keeps its own padding.
            "data-[swipe-axis=y]:inset-x-0 data-[swipe-axis=y]:border-l-(length:--app-inset-left) data-[swipe-axis=y]:border-r-(length:--app-inset-right) data-[swipe-axis=y]:border-x-transparent data-[swipe-direction=down]:bottom-0",
            // From the right. Its content keeps clear of the cutout on that
            // screen edge the same way.
            "data-[swipe-axis=x]:inset-y-0 data-[swipe-axis=x]:flex-row data-[swipe-direction=right]:right-0 data-[swipe-direction=right]:border-r-(length:--app-inset-right) data-[swipe-direction=right]:border-r-transparent",
            AT_ONCE_CLASS,
            className,
          )}
          {...props}
          // Here and not on the window: the arrow, Home and End keys stop at
          // the sheet.
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (controller.keyDown(event.nativeEvent)) event.stopPropagation();
          }}
        >
          {/* For the Tab key alone: a screen reader is not told of them. */}
          <span
            tabIndex={0}
            aria-hidden="true"
            data-sheet-edge="start"
            className="sr-only"
            onFocus={() => controller.edge("start")}
          />
          {showSwipeHandle && (
            <div
              data-slot="drawer-swipe-handle"
              aria-hidden="true"
              className={cn(
                "relative z-10 flex shrink-0 cursor-grab group-data-[swipe-axis=x]/drawer-popup:h-full group-data-[swipe-axis=x]/drawer-popup:w-3 group-data-[swipe-axis=x]/drawer-popup:items-center group-data-[swipe-axis=y]/drawer-popup:h-3 group-data-[swipe-axis=y]/drawer-popup:w-full group-data-[swipe-axis=y]/drawer-popup:justify-center group-data-[swipe-direction=down]/drawer-popup:items-end group-data-[swipe-direction=right]/drawer-popup:justify-end after:block after:shrink-0 after:rounded-full after:bg-[color-mix(in_srgb,var(--muted)_58%,transparent)] group-data-[swipe-axis=x]/drawer-popup:after:h-24 group-data-[swipe-axis=x]/drawer-popup:after:w-1 group-data-[swipe-axis=y]/drawer-popup:after:h-1 group-data-[swipe-axis=y]/drawer-popup:after:w-24 active:cursor-grabbing",
                swipeHandleClassName,
              )}
            />
          )}
          <div
            data-slot="drawer-content"
            className="flex min-h-0 flex-1 flex-col overflow-hidden overscroll-contain rounded-[inherit] select-text"
          >
            {/* A part that is loaded late must not take the shell with it. */}
            <React.Suspense fallback={null}>
              {shown ? children : null}
            </React.Suspense>
          </div>
          <span
            tabIndex={0}
            aria-hidden="true"
            data-sheet-edge="end"
            className="sr-only"
            onFocus={() => controller.edge("end")}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SheetTitle({ className, id, ...props }: React.ComponentProps<"h2">) {
  const { titleId } = useSheetContext();
  return (
    <h2
      id={id ?? titleId}
      data-slot="drawer-title"
      className={cn("text-base font-medium text-(--text)", className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  id,
  ...props
}: React.ComponentProps<"p">) {
  const { descriptionId } = useSheetContext();
  return (
    <p
      id={id ?? descriptionId}
      data-slot="drawer-description"
      className={cn("text-sm text-balance text-(--muted)", className)}
      {...props}
    />
  );
}

export { Sheet, SheetContent, SheetTitle, SheetDescription };
