import * as React from "react";
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";

import { cn } from "../../lib/utils";
import { useBackDismiss } from "../../navigation/useBackDismiss";
import { isInTopModalLayer } from "../layers/useModalLayer";
import { markDrawerOpen } from "./drawerPresence";
import { speedUpSwipeClose } from "./drawerSwipeClose";

// The popup derives its position from these variables, and Base UI changes
// their inputs on every frame of a drag. Left as ordinary custom properties
// they are inherited, so each drag frame restyled every element in the sheet
// (about 1.7ms a frame on a desktop CPU for the 31-element guest menu, four
// times that on a phone-speed CPU). Registered as non-inherited, like Base
// UI's own drawer variables, only the popup restyles. A descendant that needs
// one sets it to `inherit` (see styles/shell/mobile-navigation.css).
const POPUP_LOCAL_PROPERTIES = [
  "--translate-x",
  "--translate-y",
  "--stack-progress",
  "--stack-scale-base",
  "--stack-scale",
  "--stack-shrink",
  "--stack-peek-offset",
  "--stack-height",
  // Base UI writes these on the popup, and only the popup reads them.
  "--drawer-height",
  "--drawer-frontmost-height",
  "--nested-drawers",
];
/**
 * Base UI's own, as its DrawerPopup registers them when the first drawer
 * opens. Registering a property has the whole page restyled, in the middle
 * of that opening (a fifth of it, measured on a lesson page); done here, it
 * goes with the restyle of the app's start. Once registered, Base UI's own
 * registration does nothing.
 */
const BASE_UI_PROPERTIES: PropertyDefinition[] = [
  "--drawer-swipe-movement-x",
  "--drawer-swipe-movement-y",
  "--drawer-snap-point-offset",
].map((name) => ({
  name,
  syntax: "<length>",
  inherits: false,
  initialValue: "0px",
}));
BASE_UI_PROPERTIES.push(
  {
    name: "--drawer-swipe-progress",
    syntax: "<number>",
    inherits: false,
    initialValue: "0",
  },
  {
    name: "--drawer-swipe-strength",
    syntax: "<number>",
    inherits: false,
    initialValue: "1",
  },
);
if (typeof CSS !== "undefined" && "registerProperty" in CSS) {
  for (const property of [
    ...POPUP_LOCAL_PROPERTIES.map((name) => ({
      name,
      syntax: "*",
      inherits: false,
    })),
    ...BASE_UI_PROPERTIES,
  ]) {
    try {
      CSS.registerProperty(property);
    } catch {
      // Already registered (a hot reload re-runs this module).
    }
  }
}

/**
 * A slower, softer slide for a sheet (`glide` on DrawerContent): half a
 * second on the curve of an iOS sheet, the same for opening, closing and
 * settling after a drag, with the backdrop fading along with it.
 */
const GLIDE_POPUP =
  "duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:duration-500 data-ending-style:data-swiping:duration-500";
const GLIDE_OVERLAY = "duration-500 data-ending-style:duration-500";

type DrawerContextProps = {
  hasSnapPoints: boolean;
  modal: DrawerPrimitive.Root.Props["modal"];
  showSwipeHandle: boolean;
  swipeHandleClassName?: string;
  onSwipeHandleTap?: () => void;
  swipeDirection: NonNullable<DrawerPrimitive.Root.Props["swipeDirection"]>;
  /** Open, or still sliding closed: what counts as on screen. */
  shown: boolean;
};

export type DrawerDismissThen = (afterDismiss: () => void) => void;

const DrawerContext = React.createContext<DrawerContextProps | null>(null);

function useDrawer() {
  const context = React.useContext(DrawerContext);

  if (!context) {
    throw new Error("useDrawer must be used within a Drawer.");
  }

  return context;
}

function Drawer({
  modal = true,
  showSwipeHandle = false,
  swipeHandleClassName,
  onSwipeHandleTap,
  snapPoints,
  swipeDirection = "down",
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  onSnapPointChange,
  actionsRef: externalActionsRef,
  dismissThenRef,
  onOpenChangeComplete,
  ...props
}: DrawerPrimitive.Root.Props & {
  showSwipeHandle?: boolean;
  swipeHandleClassName?: string;
  /** A tap on the handle, not a drag. */
  onSwipeHandleTap?: () => void;
  dismissThenRef?: React.Ref<DrawerDismissThen>;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const open = openProp ?? uncontrolledOpen;
  // Base UI reports a swipe dismissal from inside the touchend task and then
  // flushes React, so the owner's re-render ran before the close could paint
  // and the sheet froze under the finger. A controlled drawer therefore
  // closes itself at once and hands the owner `onSnapPointChange(null)` and
  // `onOpenChange(false)` after the first frame of the close, while the
  // compositor slides it out. (Base UI reverts a controlled close that has
  // not reached `open` by the next frame, so the owner cannot simply be
  // updated in a transition.)
  const [swipeDismissed, setSwipeDismissed] = React.useState(false);
  // The owner has caught up with the close.
  if (swipeDismissed && openProp === false) setSwipeDismissed(false);
  const rootOpen = swipeDismissed ? false : openProp;
  // Open, or still sliding closed. A sheet kept mounted while closed
  // (`keepMounted` on DrawerContent) is not on screen for all that time.
  const [shown, setShown] = React.useState(open);
  if (open && !shown) setShown(true);
  const handleOpenChangeComplete = React.useCallback<
    NonNullable<DrawerPrimitive.Root.Props["onOpenChangeComplete"]>
  >(
    (nextOpen) => {
      if (!nextOpen) setShown(false);
      onOpenChangeComplete?.(nextOpen);
    },
    [onOpenChangeComplete],
  );

  const deferredCallsRef = React.useRef<(() => void)[]>([]);
  const deferredFrameRef = React.useRef<number | null>(null);
  const deferredTimeoutRef = React.useRef<number | null>(null);
  const deferUntilAfterFirstFrame = React.useCallback((call: () => void) => {
    deferredCallsRef.current.push(call);
    if (
      deferredFrameRef.current !== null ||
      deferredTimeoutRef.current !== null
    )
      return;
    deferredFrameRef.current = window.requestAnimationFrame(() => {
      deferredFrameRef.current = null;
      deferredTimeoutRef.current = window.setTimeout(() => {
        deferredTimeoutRef.current = null;
        const calls = deferredCallsRef.current;
        deferredCallsRef.current = [];
        for (const deferredCall of calls) deferredCall();
      });
    });
  }, []);
  React.useEffect(
    () => () => {
      if (deferredFrameRef.current !== null)
        window.cancelAnimationFrame(deferredFrameRef.current);
      if (deferredTimeoutRef.current !== null)
        window.clearTimeout(deferredTimeoutRef.current);
    },
    [],
  );
  const drawerActionsRef = React.useRef<DrawerPrimitive.Root.Actions | null>(
    null,
  );

  // The owner cancelled the last close: it asks something first.
  const closeRefusedRef = React.useRef(false);
  const dismissThen = useBackDismiss({
    open,
    onDismiss: () => {
      closeRefusedRef.current = false;
      drawerActionsRef.current?.close();
      return !closeRefusedRef.current;
    },
  });
  React.useImperativeHandle(dismissThenRef, () => dismissThen, [dismissThen]);

  const actionsRef = React.useMemo<
    React.RefObject<DrawerPrimitive.Root.Actions | null>
  >(
    () => ({
      get current() {
        return drawerActionsRef.current;
      },
      set current(actions) {
        drawerActionsRef.current = actions;
        if (externalActionsRef) externalActionsRef.current = actions;
      },
    }),
    [externalActionsRef],
  );

  const handleOpenChange = React.useCallback<
    NonNullable<DrawerPrimitive.Root.Props["onOpenChange"]>
  >(
    (nextOpen, eventDetails) => {
      // A pop-up or menu over the sheet has the focus: its Escape, not the sheet's.
      const { target } = eventDetails.event;
      if (
        eventDetails.reason === "escape-key" &&
        (isInTopModalLayer(target) ||
          (target instanceof Element && target.closest("[role=menu]")))
      ) {
        eventDetails.cancel();
        eventDetails.allowPropagation();
        return;
      }
      if (openProp === undefined) setUncontrolledOpen(nextOpen);
      const swipeClose = !nextOpen && eventDetails.reason === "swipe";
      if (swipeClose) speedUpSwipeClose(eventDetails.event);
      if (swipeClose && openProp !== undefined) {
        setSwipeDismissed(true);
        deferUntilAfterFirstFrame(() => {
          onOpenChange?.(nextOpen, eventDetails);
          if (eventDetails.isCanceled) setSwipeDismissed(false);
        });
        return;
      }
      onOpenChange?.(nextOpen, eventDetails);
      closeRefusedRef.current = eventDetails.isCanceled;
    },
    [deferUntilAfterFirstFrame, onOpenChange, openProp],
  );

  const handleSnapPointChange = React.useCallback<
    NonNullable<DrawerPrimitive.Root.Props["onSnapPointChange"]>
  >(
    (snapPoint, eventDetails) => {
      if (
        openProp !== undefined &&
        snapPoint === null &&
        eventDetails.reason === "swipe"
      ) {
        deferUntilAfterFirstFrame(() =>
          onSnapPointChange?.(snapPoint, eventDetails),
        );
        return;
      }
      onSnapPointChange?.(snapPoint, eventDetails);
    },
    [deferUntilAfterFirstFrame, onSnapPointChange, openProp],
  );

  const hasSnapPoints = snapPoints != null && snapPoints.length > 0;
  const contextValue = React.useMemo(
    () => ({
      hasSnapPoints,
      modal,
      showSwipeHandle,
      swipeHandleClassName,
      onSwipeHandleTap,
      swipeDirection,
      shown,
    }),
    [
      hasSnapPoints,
      modal,
      showSwipeHandle,
      swipeHandleClassName,
      onSwipeHandleTap,
      swipeDirection,
      shown,
    ],
  );

  return (
    <DrawerContext.Provider value={contextValue}>
      <DrawerPrimitive.Root
        data-slot="drawer"
        modal={modal}
        open={rootOpen}
        defaultOpen={defaultOpen}
        onOpenChange={handleOpenChange}
        onOpenChangeComplete={handleOpenChangeComplete}
        onSnapPointChange={
          onSnapPointChange ? handleSnapPointChange : undefined
        }
        actionsRef={actionsRef}
        snapPoints={snapPoints}
        swipeDirection={swipeDirection}
        {...props}
      />
    </DrawerContext.Provider>
  );
}

function DrawerTrigger({ ...props }: DrawerPrimitive.Trigger.Props) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />;
}

function DrawerPortal({ ...props }: DrawerPrimitive.Portal.Props) {
  return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />;
}

function DrawerClose({ ...props }: DrawerPrimitive.Close.Props) {
  return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerOverlay({
  className,
  ...props
}: DrawerPrimitive.Backdrop.Props) {
  return (
    <DrawerPrimitive.Backdrop
      data-slot="drawer-overlay"
      className={cn(
        "fixed inset-0 z-180 min-h-dvh bg-black/60 opacity-[max(var(--drawer-overlay-min-opacity,0),calc(1-var(--drawer-swipe-progress)))] transition-opacity duration-160 ease-[cubic-bezier(0.32,0.72,0,1)] select-none data-ending-style:pointer-events-none data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength)*160ms)] data-snap-points:[--drawer-overlay-min-opacity:0.5] data-starting-style:opacity-0 data-swiping:duration-0 supports-[-webkit-touch-callout:none]:absolute",
        className,
      )}
      {...props}
    />
  );
}

function DrawerSwipeHandle({
  className,
  onTap,
  ...props
}: React.ComponentProps<"div"> & { onTap?: () => void }) {
  return (
    <div
      data-slot="drawer-swipe-handle"
      aria-hidden="true"
      className={cn(
        "relative z-10 flex shrink-0 cursor-grab transition-opacity duration-150 group-data-nested-drawer-open/drawer-popup:opacity-0 group-data-nested-drawer-swiping/drawer-popup:opacity-100 group-data-[swipe-axis=x]/drawer-popup:h-full group-data-[swipe-axis=x]/drawer-popup:w-3 group-data-[swipe-axis=x]/drawer-popup:items-center group-data-[swipe-axis=y]/drawer-popup:h-3 group-data-[swipe-axis=y]/drawer-popup:w-full group-data-[swipe-axis=y]/drawer-popup:justify-center group-data-[swipe-direction=down]/drawer-popup:items-end group-data-[swipe-direction=left]/drawer-popup:order-last group-data-[swipe-direction=left]/drawer-popup:justify-start group-data-[swipe-direction=right]/drawer-popup:justify-end group-data-[swipe-direction=up]/drawer-popup:order-last group-data-[swipe-direction=up]/drawer-popup:items-start after:block after:shrink-0 after:rounded-full after:bg-[color-mix(in_srgb,var(--muted)_58%,transparent)] group-data-[swipe-axis=x]/drawer-popup:after:h-24 group-data-[swipe-axis=x]/drawer-popup:after:w-1 group-data-[swipe-axis=y]/drawer-popup:after:h-1 group-data-[swipe-axis=y]/drawer-popup:after:w-24 active:cursor-grabbing",
        // A finger needs more than the bar to hit.
        onTap &&
          "before:absolute before:top-0 before:left-1/2 before:h-8 before:w-32 before:-translate-x-1/2 peer-focus-visible:after:outline-2 peer-focus-visible:after:outline-offset-2 peer-focus-visible:after:outline-(--accent)",
        className,
      )}
      // Not `onClick`: the drag takes the mouse, so its click lands elsewhere.
      onPointerDown={({ button, pointerId, screenY }) => {
        if (!onTap || button !== 0) return;
        const press = new AbortController();
        const end = (event: PointerEvent) => {
          if (event.pointerId !== pointerId) return;
          press.abort();
          // After the drag has let go of the sheet.
          if (
            event.type === "pointerup" &&
            Math.abs(event.screenY - screenY) < 6
          )
            window.setTimeout(onTap, 0);
        };
        window.addEventListener("pointerup", end, press);
        window.addEventListener("pointercancel", end, press);
      }}
      {...props}
    />
  );
}

type DrawerContentProps = DrawerPrimitive.Popup.Props & {
  /**
   * Keeps the sheet and what it holds in the page while closed (hidden), so
   * that opening it does not build it first. The phone's "You" sheet, built
   * on the tap that opened it, stood still for 0.8 s at phone speed the
   * first time (8 Dec 2026). Turn it on once the page has settled
   * (useMountWhenSettled), not with the page.
   */
  keepMounted?: boolean;
  /** The slower, softer slide (see GLIDE_POPUP). */
  glide?: boolean;
  viewportClassName?: string;
  viewportStyle?: React.CSSProperties;
  floatingContent?: React.ReactNode;
};

/** Counts this sheet as on screen while it is open or sliding closed. */
function DrawerPresenceMark() {
  const { shown } = useDrawer();
  React.useLayoutEffect(() => (shown ? markDrawerOpen() : undefined), [shown]);
  return null;
}

function DrawerContent({
  className,
  children,
  viewportClassName,
  viewportStyle,
  floatingContent,
  keepMounted = false,
  glide = false,
  ...props
}: DrawerContentProps) {
  const {
    hasSnapPoints,
    modal,
    showSwipeHandle,
    swipeHandleClassName,
    onSwipeHandleTap,
    swipeDirection,
  } = useDrawer();
  const swipeAxis =
    swipeDirection === "down" || swipeDirection === "up" ? "y" : "x";

  return (
    <DrawerPortal data-slot="drawer-portal" keepMounted={keepMounted}>
      {modal === true && (
        <DrawerOverlay
          data-snap-points={hasSnapPoints ? "" : undefined}
          className={glide ? GLIDE_OVERLAY : undefined}
        />
      )}
      <DrawerPrimitive.Viewport
        data-slot="drawer-viewport"
        data-modal={modal}
        className={cn(
          "pointer-events-none fixed inset-0 z-180 select-none data-[modal=true]:pointer-events-auto",
          viewportClassName,
        )}
        style={viewportStyle}
      >
        <DrawerPresenceMark />
        <DrawerPrimitive.Popup
          data-slot="drawer-popup"
          data-swipe-axis={swipeAxis}
          data-glide={glide ? "" : undefined}
          data-snap-points={hasSnapPoints ? "" : undefined}
          className={cn(
            // Base.
            "group/drawer-popup pointer-events-auto fixed z-180 m-(--drawer-inset,0px) flex h-(--drawer-content-height) max-h-(--drawer-content-max-height,none) min-h-0 w-(--drawer-content-width,auto) transform-[translate3d(var(--translate-x,0px),var(--translate-y,0px),0)_scale(var(--stack-scale))] flex-col border-(--border) bg-(--surface) text-sm text-(--text) transition-[transform,height,opacity,filter] duration-160 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform outline-none select-none [interpolate-size:allow-keywords] data-[swipe-direction=down]:rounded-t-xl data-[swipe-direction=down]:border-t data-[swipe-direction=left]:rounded-r-xl data-[swipe-direction=left]:border-r data-[swipe-direction=right]:rounded-l-xl data-[swipe-direction=right]:border-l data-[swipe-direction=up]:rounded-b-xl data-[swipe-direction=up]:border-b",
            // Nested.
            "data-nested-drawer-open:overflow-hidden data-nested-drawer-open:brightness-95",
            // Bleed.
            "after:pointer-events-none after:absolute after:bg-(--drawer-bleed-background,var(--surface)) data-[swipe-axis=x]:after:inset-y-0 data-[swipe-axis=x]:after:w-(--bleed) data-[swipe-axis=y]:after:inset-x-0 data-[swipe-axis=y]:after:h-(--bleed) data-[swipe-direction=down]:after:top-full data-[swipe-direction=left]:after:right-full data-[swipe-direction=right]:after:left-full data-[swipe-direction=up]:after:bottom-full",
            // Sizing.
            "[--drawer-content-height:var(--drawer-height,auto)] data-[swipe-axis=x]:[--drawer-content-width:75%] data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-6rem)] data-[swipe-axis=y]:data-snap-points:[--drawer-content-height:100dvh] data-[swipe-axis=x]:sm:[--drawer-content-width:24rem]",
            // Stack.
            "[--bleed:3rem] [--peek:1rem] [--stack-height:var(--drawer-frontmost-height,var(--drawer-height,0px))] [--stack-peek-offset:max(0px,calc((var(--nested-drawers)-var(--stack-progress))*var(--peek)))] [--stack-progress:clamp(0,var(--drawer-swipe-progress),1)] [--stack-scale-base:max(0,calc(1-(var(--nested-drawers)*var(--stack-step))))] [--stack-scale:clamp(0,calc(var(--stack-scale-base)+(var(--stack-step)*var(--stack-progress))),1)] [--stack-shrink:calc(1-var(--stack-scale))] [--stack-step:0.05]",
            // Transitions.
            "data-ending-style:transform-(--closed-transform) data-ending-style:opacity-[0.9999] data-ending-style:transition-[transform,opacity,filter] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*160ms)] data-nested-drawer-swiping:duration-0 data-ending-style:data-nested-drawer-swiping:duration-[calc(var(--drawer-swipe-strength)*160ms)] data-starting-style:transform-(--closed-transform) data-swiping:duration-0 data-ending-style:data-swiping:duration-[calc(var(--drawer-swipe-strength)*160ms)]",
            // Axis: y. Full width: its content keeps clear of the cutout on
            // an iPhone held sideways (0 elsewhere). A transparent side
            // border its background paints under, so each sheet keeps its
            // own side padding.
            "data-[swipe-axis=y]:inset-x-0 data-[swipe-axis=y]:border-l-(length:--app-inset-left) data-[swipe-axis=y]:border-r-(length:--app-inset-right) data-[swipe-axis=y]:border-x-transparent data-[swipe-axis=y]:data-nested-drawer-open:h-(--stack-height)",
            // Axis: x. Its content keeps clear of the cutout on the screen
            // edge it opens from (an iPhone held sideways; 0 elsewhere): a
            // transparent border its background paints under.
            "data-[swipe-axis=x]:inset-y-0 data-[swipe-axis=x]:flex-row data-[swipe-direction=left]:border-l-(length:--app-inset-left) data-[swipe-direction=left]:border-l-transparent data-[swipe-direction=right]:border-r-(length:--app-inset-right) data-[swipe-direction=right]:border-r-transparent",
            // Direction: down.
            "data-[swipe-direction=down]:bottom-0 data-[swipe-direction=down]:origin-bottom data-[swipe-direction=down]:[--closed-transform:translate3d(0,calc(100%+var(--drawer-inset,0px)+2px),0)] data-[swipe-direction=down]:[--translate-y:calc(var(--drawer-snap-point-offset,0px)+var(--drawer-swipe-movement-y)-var(--stack-peek-offset)-(var(--stack-shrink)*var(--stack-height)))]",
            // Direction: up.
            "data-[swipe-direction=up]:top-0 data-[swipe-direction=up]:origin-top data-[swipe-direction=up]:[--closed-transform:translate3d(0,calc(-100%-var(--drawer-inset,0px)-2px),0)] data-[swipe-direction=up]:[--translate-y:calc(var(--drawer-snap-point-offset,0px)+var(--drawer-swipe-movement-y)+var(--stack-peek-offset)+(var(--stack-shrink)*var(--stack-height)))]",
            // Direction: left.
            "data-[swipe-direction=left]:left-0 data-[swipe-direction=left]:origin-left data-[swipe-direction=left]:[--closed-transform:translate3d(calc(-100%-var(--drawer-inset,0px)-2px),0,0)] data-[swipe-direction=left]:[--translate-x:calc(var(--drawer-swipe-movement-x)+var(--stack-peek-offset)+(var(--stack-shrink)*100%))]",
            // Direction: right.
            "data-[swipe-direction=right]:right-0 data-[swipe-direction=right]:origin-right data-[swipe-direction=right]:[--closed-transform:translate3d(calc(100%+var(--drawer-inset,0px)+2px),0,0)] data-[swipe-direction=right]:[--translate-x:calc(var(--drawer-swipe-movement-x)-var(--stack-peek-offset)-(var(--stack-shrink)*100%))]",
            glide && GLIDE_POPUP,
            className,
          )}
          {...props}
        >
          {/* The handle's tap, for the keyboard and a screen reader. */}
          {showSwipeHandle && onSwipeHandleTap && (
            <button
              type="button"
              className="peer sr-only"
              onClick={onSwipeHandleTap}
            >
              Change height
            </button>
          )}
          {showSwipeHandle && (
            <DrawerSwipeHandle
              className={swipeHandleClassName}
              onTap={onSwipeHandleTap}
            />
          )}
          {/* No `group-data-swiping` class here: such a rule restyles the whole
              sheet at every touch and release. */}
          <DrawerPrimitive.Content
            data-slot="drawer-content"
            className={cn(
              "flex min-h-0 flex-1 flex-col overflow-hidden overscroll-contain rounded-[inherit] transition-opacity duration-120 ease-[cubic-bezier(0.45,1.005,0,1.005)] select-text group-data-nested-drawer-open/drawer-popup:opacity-0 group-data-nested-drawer-swiping/drawer-popup:opacity-100",
            )}
          >
            {children}
          </DrawerPrimitive.Content>
          {floatingContent}
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPortal>
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn(
        "flex shrink-0 flex-col gap-0.5 p-4 pb-0 group-data-[swipe-axis=y]/drawer-popup:text-center md:gap-0.5 md:text-left",
        className,
      )}
      {...props}
    />
  );
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn("mt-auto flex shrink-0 flex-col gap-2 p-4 pt-0", className)}
      {...props}
    />
  );
}

function DrawerTitle({ className, ...props }: DrawerPrimitive.Title.Props) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      className={cn("text-base font-medium text-(--text)", className)}
      {...props}
    />
  );
}

function DrawerDescription({
  className,
  ...props
}: DrawerPrimitive.Description.Props) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      className={cn("text-sm text-balance text-(--muted)", className)}
      {...props}
    />
  );
}

export {
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerSwipeHandle,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};
