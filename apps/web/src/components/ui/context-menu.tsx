import * as React from "react";
import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";

import { cn } from "../../lib/utils";
import { useBackDismiss } from "../../navigation/useBackDismiss";
import { useScreenEdgePadding } from "../../shell/useScreenEdgePadding";

export type ContextMenuAnchor = ContextMenuPrimitive.Positioner.Props["anchor"];

type DismissThen = (afterDismiss: () => void) => void;

const ContextMenuDismissContext = React.createContext<DismissThen | null>(null);

/**
 * Closes the context menu the caller is in, then runs `afterDismiss` once the
 * menu's history entry is gone. An item that navigates must go through this.
 */
export function useContextMenuDismissThen(): DismissThen {
  return React.useContext(ContextMenuDismissContext) ?? ((run) => run());
}

function ContextMenu({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  actionsRef: externalActionsRef,
  ...props
}: ContextMenuPrimitive.Root.Props) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const open = openProp ?? uncontrolledOpen;
  const menuActionsRef = React.useRef<ContextMenuPrimitive.Root.Actions | null>(
    null,
  );

  const dismissThen = useBackDismiss({
    open,
    onDismiss: () => menuActionsRef.current?.close(),
  });

  const actionsRef = React.useMemo<
    React.RefObject<ContextMenuPrimitive.Root.Actions | null>
  >(
    () => ({
      get current() {
        return menuActionsRef.current;
      },
      set current(actions) {
        menuActionsRef.current = actions;
        if (externalActionsRef) externalActionsRef.current = actions;
      },
    }),
    [externalActionsRef],
  );

  const handleOpenChange = React.useCallback<
    NonNullable<ContextMenuPrimitive.Root.Props["onOpenChange"]>
  >(
    (nextOpen, eventDetails) => {
      if (openProp === undefined) setUncontrolledOpen(nextOpen);
      onOpenChange?.(nextOpen, eventDetails);
    },
    [onOpenChange, openProp],
  );

  return (
    <ContextMenuDismissContext.Provider value={dismissThen}>
      <ContextMenuPrimitive.Root
        data-slot="context-menu"
        open={open}
        onOpenChange={handleOpenChange}
        actionsRef={actionsRef}
        {...props}
      />
    </ContextMenuDismissContext.Provider>
  );
}

function ContextMenuTrigger({
  className,
  ...props
}: ContextMenuPrimitive.Trigger.Props) {
  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      className={cn("touch-pan-y", className)}
      {...props}
    />
  );
}

function ContextMenuContent({
  className,
  align = "start",
  alignOffset = 4,
  anchor,
  collisionAvoidance,
  collisionBoundary,
  collisionPadding,
  portalContainer,
  side = "right",
  sideOffset = 0,
  ...props
}: ContextMenuPrimitive.Popup.Props &
  Pick<
    ContextMenuPrimitive.Positioner.Props,
    | "align"
    | "alignOffset"
    | "anchor"
    | "collisionAvoidance"
    | "collisionBoundary"
    | "collisionPadding"
    | "side"
    | "sideOffset"
  > & {
    portalContainer?: ContextMenuPrimitive.Portal.Props["container"];
  }) {
  const edgePadding = useScreenEdgePadding(
    typeof collisionPadding === "number" ? collisionPadding : 5,
  );
  return (
    // Base UI's backdrop (see dropdown-menu.tsx) raised over raised content,
    // so a press outside the menu only closes it.
    <ContextMenuPrimitive.Portal
      container={portalContainer}
      data-slot="context-menu-portal"
      className="[&>[data-base-ui-inert]]:z-1599"
    >
      <ContextMenuPrimitive.Positioner
        className="isolate z-1600 outline-none"
        align={align}
        alignOffset={alignOffset}
        anchor={anchor}
        collisionAvoidance={collisionAvoidance}
        collisionBoundary={collisionBoundary}
        // Base UI's default margin (5) or the given one, plus the screen's
        // safe-area insets.
        collisionPadding={
          collisionPadding === undefined || typeof collisionPadding === "number"
            ? edgePadding
            : collisionPadding
        }
        side={side}
        sideOffset={sideOffset}
      >
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-content"
          className={cn(
            "z-1600 max-h-(--available-height) min-w-52 max-w-[min(19rem,calc(100vw-1rem))] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-xl border border-(--border) bg-[color-mix(in_srgb,var(--surface)_94%,transparent)] p-1.5 text-(--text) shadow-[0_18px_48px_rgb(0_0_0/0.3)] backdrop-blur-xl transition-[transform,opacity] duration-100 ease-out outline-none data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0",
            className,
          )}
          {...props}
        />
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPrimitive.Portal>
  );
}

function ContextMenuLabel({
  className,
  ...props
}: ContextMenuPrimitive.GroupLabel.Props) {
  return (
    <ContextMenuPrimitive.GroupLabel
      data-slot="context-menu-label"
      className={cn(
        "px-2.5 py-1.5 text-xs font-semibold text-(--muted)",
        className,
      )}
      {...props}
    />
  );
}

function ContextMenuGroup({ ...props }: ContextMenuPrimitive.Group.Props) {
  return (
    <ContextMenuPrimitive.Group data-slot="context-menu-group" {...props} />
  );
}

const itemClasses =
  "relative flex cursor-default items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-(--text-secondary) outline-none select-none data-highlighted:bg-(--hover) data-highlighted:text-(--text) data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0";

function ContextMenuItem({
  className,
  dismissBeforeClick = false,
  onClick,
  ...props
}: ContextMenuPrimitive.Item.Props & {
  /** Closes the menu and pops its Back entry before running `onClick` (for items that navigate). */
  dismissBeforeClick?: boolean;
}) {
  const dismissThen = useContextMenuDismissThen();
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      className={cn(itemClasses, className)}
      onClick={
        dismissBeforeClick && onClick
          ? (event) => dismissThen(() => onClick(event))
          : onClick
      }
      {...props}
    />
  );
}

/**
 * An item that is a setting: its words (with an icon, like the items
 * around it) and, at the row's right edge, a small switch that is on or
 * off. The menu stays open as it is switched. (The dropdown menu has the
 * same; the two primitives are different, so each draws its own.)
 */
function ContextMenuSwitchItem({
  className,
  children,
  closeOnClick = false,
  ...props
}: ContextMenuPrimitive.CheckboxItem.Props) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      data-slot="context-menu-switch-item"
      className={cn(itemClasses, "gap-2.5", className)}
      closeOnClick={closeOnClick}
      {...props}
    >
      {children}
      <span aria-hidden="true" className={switchClasses}>
        <span className={switchKnobClasses} />
      </span>
    </ContextMenuPrimitive.CheckboxItem>
  );
}

/** See `DropdownMenuSwitchItem` in dropdown-menu.tsx. */
const switchClasses =
  "ml-auto flex h-5 w-8.5 shrink-0 items-center rounded-full bg-[color-mix(in_srgb,var(--text)_22%,transparent)] p-0.5 transition-colors duration-150 [[data-checked]>&]:bg-(--accent)";
const switchKnobClasses =
  "block size-4 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.28)] transition-transform duration-150 [[data-checked]_&]:translate-x-3.5 [[data-checked]_&]:bg-(--on-accent,#fff) motion-reduce:transition-none";

function ContextMenuSeparator({
  className,
  ...props
}: ContextMenuPrimitive.Separator.Props) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn("mx-1 my-1 h-px bg-(--border)", className)}
      {...props}
    />
  );
}

export {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSwitchItem,
  ContextMenuTrigger,
};
