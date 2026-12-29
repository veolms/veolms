import type { MouseEventHandler, PointerEventHandler } from "react";
import { isModifiedLinkClick } from "../components/PageBackButton";
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { SidebarToggleIcon } from "./SidebarToggleIcon";
import { AcademyLogo } from "../components/AcademyLogo";
import { useBrand } from "../store/academyBrand";
import {
  SIDEBAR_BRAND_CLASS,
  SIDEBAR_COLLAPSE_BUTTON_CLASS,
} from "./academyShellClasses";

export interface SidebarBrandProps {
  sidebarBrandTitle:
    | "Navigation"
    | "Double-click to pin sidebar"
    | "Double-click to float sidebar";
  preventSidebarBrandTextSelection: (
    event: ReactMouseEvent<HTMLElement>,
  ) => void;
  handleSidebarBrandPress: (event: ReactPointerEvent<HTMLElement>) => void;
  sidebarLogoGesture: {
    readonly isSecondPressHolding: boolean;
    readonly handlers: {
      onClick: MouseEventHandler<HTMLAnchorElement>;
      onLostPointerCapture: PointerEventHandler<HTMLAnchorElement>;
      onPointerCancel: PointerEventHandler<HTMLAnchorElement>;
      onPointerDown: PointerEventHandler<HTMLAnchorElement>;
      onPointerMove: PointerEventHandler<HTMLAnchorElement>;
      onPointerUp: PointerEventHandler<HTMLAnchorElement>;
    };
  };
  sidebarControlKey: "prerender" | "client";
  sidebarControlAction:
    | "Close navigation"
    | "Pin navigation"
    | "Expand navigation"
    | "Collapse navigation";
  compactNavigation: boolean;
  sidebarCollapsed: boolean;
  primaryShortcutModifier: "Control" | "Meta";
  sidebarControlTitle: string;
  sidebarToggleGesture: {
    readonly isSecondPressHolding: boolean;
    readonly handlers: {
      onClick: MouseEventHandler<HTMLButtonElement>;
      onLostPointerCapture: PointerEventHandler<HTMLButtonElement>;
      onPointerCancel: PointerEventHandler<HTMLButtonElement>;
      onPointerDown: PointerEventHandler<HTMLButtonElement>;
      onPointerMove: PointerEventHandler<HTMLButtonElement>;
      onPointerUp: PointerEventHandler<HTMLButtonElement>;
    };
  };
  sidebarVisuallyCollapsed: boolean;
  sidebarPresentedAsOverlay: boolean;
  sidebarDraggedToCollapsedWidth: boolean;
}

export function SidebarBrand({
  sidebarBrandTitle,
  preventSidebarBrandTextSelection,
  handleSidebarBrandPress,
  sidebarLogoGesture,
  sidebarControlKey,
  sidebarControlAction,
  compactNavigation,
  sidebarCollapsed,
  primaryShortcutModifier,
  sidebarControlTitle,
  sidebarToggleGesture,
  sidebarVisuallyCollapsed,
  sidebarPresentedAsOverlay,
  sidebarDraggedToCollapsedWidth,
}: SidebarBrandProps) {
  const { name, logoUrl, legacy } = useBrand();
  // prettier-ignore
  return (
    <div
      className={SIDEBAR_BRAND_CLASS}
      title={sidebarBrandTitle}
      data-double-tap-ignore
      onMouseDown={preventSidebarBrandTextSelection}
      onPointerUp={handleSidebarBrandPress}
    >
      <a
        href="/"
        className="courses-logo-clip outline-offset-2 focus-visible:outline-2 focus-visible:outline-(--accent) [-webkit-touch-callout:none]"
        data-sidebar-resize-reader=""
        aria-label={name}
        title="Home. Click, then hold to float the sidebar"
        draggable={false}
        // Out of the collapsed rail the logo is not seen, so Tab skips it.
        tabIndex={sidebarVisuallyCollapsed && !compactNavigation ? -1 : undefined}
        data-second-press-holding={
          sidebarLogoGesture.isSecondPressHolding || undefined
        }
        {...sidebarLogoGesture.handlers}
        onClick={(event) => {
          // Ctrl or Cmd click is the browser's: Home in a new tab.
          if (isModifiedLinkClick(event)) return;
          event.preventDefault();
          sidebarLogoGesture.handlers.onClick(event);
        }}
        onContextMenu={(event) => {
          // A finger held on the logo floats the sidebar, not a link menu.
          if (sidebarLogoGesture.isSecondPressHolding) event.preventDefault();
        }}
        // The legacy logo is sized as the link's own child.
        {...(legacy && !logoUrl
          ? { dangerouslySetInnerHTML: { __html: legacy.logoSvg } }
          : { children: <AcademyLogo withInitial /> })}
      />
      <button
        key={sidebarControlKey}
        type="button"
        className={SIDEBAR_COLLAPSE_BUTTON_CLASS}
        aria-label={sidebarControlAction}
        aria-pressed={compactNavigation ? undefined : sidebarCollapsed}
        aria-keyshortcuts={`${primaryShortcutModifier}+B`}
        title={sidebarControlTitle}
        data-second-press-holding={
          sidebarToggleGesture.isSecondPressHolding || undefined
        }
        {...sidebarToggleGesture.handlers}
      >
        <span
          className="sidebar-collapse__asset [--sidebar-resize-preview-width:inherit]"
          aria-hidden="true"
        >
          <SidebarToggleIcon
            direction={
              compactNavigation
                ? "left"
                : sidebarVisuallyCollapsed ||
                    sidebarPresentedAsOverlay ||
                    sidebarDraggedToCollapsedWidth
                  ? "right"
                  : "left"
            }
          />
        </span>
      </button>
    </div>
  );
}
