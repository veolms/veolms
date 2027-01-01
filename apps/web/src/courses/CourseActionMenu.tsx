import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import type { Icon } from "@phosphor-icons/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent,
  ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { isModifiedLinkClick } from "../components/PageBackButton";
import { movedSince } from "../lib/movedSince";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { readAppInsets } from "../shell/readAppInsets";

const courseMenuWidth = 238;
const courseMenuGap = 8;
const courseMenuViewportPadding = 12;
type CourseMenuHorizontalPlacement = "right" | "left" | "aligned";
type CourseMenuVerticalPlacement = "below" | "above";

interface CourseMenuPosition {
  left: number;
  top: number;
  maxHeight: number;
}

type DismissMenuThen = (afterDismiss: () => void) => void;
const CourseMenuDismissContext = createContext<DismissMenuThen | null>(null);

export interface MenuActionProps {
  Icon?: Icon;
  icon?: ReactNode;
  label: string;
  /** A quieter second line under the label. */
  description?: string;
  /** When set (and not disabled), renders as `<a href>` so middle-click and copy-link work. */
  href?: string;
  onClick: () => void;
  onIntent?: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /**
   * Runs `onClick` on the click itself and keeps the menu open for this
   * long afterwards, so the item can show what happened ("Copied") before
   * the menu closes. Without it the menu closes first and then runs
   * `onClick`, which is too late for anything the browser only allows
   * during a click, such as copying.
   */
  stayOpenMs?: number;
}

export function MenuAction({
  Icon,
  icon,
  label,
  description,
  href,
  onClick,
  onIntent,
  destructive,
  disabled = false,
  stayOpenMs,
}: MenuActionProps) {
  const dismissThen = useContext(CourseMenuDismissContext);
  const closeTimerRef = useRef<number | undefined>(undefined);
  // The item is gone once the menu closes; a pending close must not then
  // act on a menu that is already shut.
  useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);

  const classes = `flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[0.78rem] no-underline transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) ${
    disabled
      ? "cursor-not-allowed text-(--muted) opacity-60"
      : destructive
        ? "text-(--danger) hover:bg-rose-500/10"
        : "text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)"
  }`;

  const content = (
    <>
      {icon ??
        (Icon ? <Icon size={17} weight="regular" aria-hidden="true" /> : null)}
      {description ? (
        <span className="flex min-w-0 flex-col py-1.5">
          <span>{label}</span>
          <span className="text-[0.68rem] text-(--muted)">{description}</span>
        </span>
      ) : (
        <span>{label}</span>
      )}
    </>
  );

  const handleActionClick = (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    if (href && !disabled && isModifiedLinkClick(event)) {
      return;
    }
    if (href) {
      event.preventDefault();
    }
    if (stayOpenMs !== undefined) {
      onClick();
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = window.setTimeout(
        () => dismissThen?.(() => undefined),
        stayOpenMs,
      );
      return;
    }
    if (dismissThen) dismissThen(onClick);
    else onClick();
  };

  if (href && !disabled) {
    return (
      <a
        href={href}
        role="menuitem"
        tabIndex={-1}
        className={classes}
        onPointerEnter={onIntent}
        onFocus={onIntent}
        onClick={handleActionClick}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className={classes}
      aria-disabled={disabled ? "true" : undefined}
      disabled={disabled}
      onPointerEnter={onIntent}
      onFocus={onIntent}
      onClick={handleActionClick}
    >
      {content}
    </button>
  );
}

export function MenuDivider() {
  return <div className="my-1 h-px bg-(--border)" aria-hidden="true" />;
}

interface CourseActionMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Dismisses this transient menu when its owning surface begins scrolling. */
  dismissOnScroll?: boolean;
  ariaLabel: string;
  menuLabel?: string;
  children: ReactNode;
  className?: string;
  triggerClassName?: string;
  triggerVisualClassName?: string;
  menuClassName?: string;
  dataMenu?: string;
  anchorPoint?: { x: number; y: number } | null;
}

export function CourseActionMenu({
  open,
  onOpenChange,
  dismissOnScroll = false,
  ariaLabel,
  menuLabel = ariaLabel,
  children,
  className = "relative z-30 ml-auto shrink-0",
  triggerClassName = "size-10",
  triggerVisualClassName = "size-9",
  menuClassName = "",
  dataMenu,
  anchorPoint,
}: CourseActionMenuProps) {
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuPointerInteractionRef = useRef(false);
  const [menuHorizontalPlacement, setMenuHorizontalPlacement] =
    useState<CourseMenuHorizontalPlacement>("right");
  const [menuVerticalPlacement, setMenuVerticalPlacement] =
    useState<CourseMenuVerticalPlacement>("below");
  const [menuPosition, setMenuPosition] = useState<CourseMenuPosition | null>(
    null,
  );
  const [menuPressPulse, setMenuPressPulse] = useState(0);
  const [menuKeyboardFocus, setMenuKeyboardFocus] = useState(false);

  const dismissMenuThen = useBackDismiss({
    open,
    onDismiss: () => onOpenChange(false),
  });

  const updateMenuPlacement = useCallback(() => {
    const button = menuButtonRef.current;
    const menu = menuRef.current;
    if (!button || !menu || typeof window === "undefined") return;

    const buttonBounds = button.getBoundingClientRect();
    const menuBounds = menu.getBoundingClientRect();
    // The window's edges, and the iPhone's status bar, cutout and home
    // indicator (0 elsewhere).
    const edge = readAppInsets();
    const padTop = courseMenuViewportPadding + edge.top;
    const padRight = courseMenuViewportPadding + edge.right;
    const padBottom = courseMenuViewportPadding + edge.bottom;
    const padLeft = courseMenuViewportPadding + edge.left;
    const maxHeight = Math.max(80, window.innerHeight - padTop - padBottom);
    const width = Math.min(
      menu.offsetWidth || menuBounds.width || courseMenuWidth,
      window.innerWidth - padLeft - padRight,
    );
    const measuredHeight =
      menu.scrollHeight || menu.offsetHeight || menuBounds.height;
    const height = Math.min(measuredHeight || maxHeight, maxHeight);

    if (anchorPoint) {
      const roomOnRight = window.innerWidth - padRight - anchorPoint.x;
      const roomBelow = window.innerHeight - padBottom - anchorPoint.y;
      const horizontalPlacement: CourseMenuHorizontalPlacement =
        roomOnRight >= width + courseMenuGap ? "right" : "left";
      const verticalPlacement: CourseMenuVerticalPlacement =
        roomBelow >= height + courseMenuGap ? "below" : "above";
      const naturalLeft =
        horizontalPlacement === "right"
          ? anchorPoint.x + courseMenuGap
          : anchorPoint.x - width - courseMenuGap;
      const naturalTop =
        verticalPlacement === "below"
          ? anchorPoint.y + courseMenuGap
          : anchorPoint.y - height - courseMenuGap;
      const left = Math.min(
        Math.max(padLeft, naturalLeft),
        window.innerWidth - padRight - width,
      );
      const top = Math.min(
        Math.max(padTop, naturalTop),
        window.innerHeight - padBottom - height,
      );

      setMenuHorizontalPlacement(horizontalPlacement);
      setMenuVerticalPlacement(verticalPlacement);
      setMenuPosition((current) => {
        if (
          current?.left === left &&
          current.top === top &&
          current.maxHeight === maxHeight
        )
          return current;
        return { left, top, maxHeight };
      });
      return;
    }

    const roomOnRight = window.innerWidth - padRight - buttonBounds.right;
    const roomOnLeft = buttonBounds.left - padLeft;
    const roomBelow = window.innerHeight - padBottom - buttonBounds.bottom;
    const roomAbove = buttonBounds.top - padTop;
    const horizontalPlacement: CourseMenuHorizontalPlacement =
      roomOnRight >= width + courseMenuGap
        ? "right"
        : roomOnLeft >= width + courseMenuGap
          ? "left"
          : "aligned";
    const verticalPlacement: CourseMenuVerticalPlacement =
      roomBelow >= height + courseMenuGap
        ? "below"
        : roomAbove >= height + courseMenuGap || roomAbove > roomBelow
          ? "above"
          : "below";
    const alignmentGap = horizontalPlacement === "aligned" ? courseMenuGap : 0;
    const naturalLeft =
      horizontalPlacement === "right"
        ? buttonBounds.right
        : horizontalPlacement === "left"
          ? buttonBounds.left - width
          : buttonBounds.left;
    const naturalTop =
      verticalPlacement === "above"
        ? buttonBounds.top - height - alignmentGap
        : buttonBounds.bottom + alignmentGap;
    const left = Math.min(
      Math.max(padLeft, naturalLeft),
      window.innerWidth - padRight - width,
    );
    const top = Math.min(
      Math.max(padTop, naturalTop),
      window.innerHeight - padBottom - height,
    );

    setMenuHorizontalPlacement(horizontalPlacement);
    setMenuVerticalPlacement(verticalPlacement);
    setMenuPosition((current) => {
      if (
        current?.left === left &&
        current.top === top &&
        current.maxHeight === maxHeight
      )
        return current;
      return { left, top, maxHeight };
    });
  }, [anchorPoint]);

  useLayoutEffect(() => {
    if (!open || typeof window === "undefined") {
      setMenuPosition(null);
      return;
    }

    updateMenuPlacement();
  }, [open, updateMenuPlacement]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return undefined;
    const frame = window.requestAnimationFrame(() => {
      menuRef.current
        ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
        ?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    const closeFromOutside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (
        menuButtonRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      )
        return;
      dismissMenuThen(() => {});
    };
    const closeFromKeyboard = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dismissMenuThen(() => menuButtonRef.current?.focus());
    };
    let repositionFrame = 0;
    const reposition = () => {
      if (repositionFrame) return;
      repositionFrame = window.requestAnimationFrame(() => {
        repositionFrame = 0;
        updateMenuPlacement();
      });
    };
    const buttonMoved = movedSince(menuButtonRef.current);
    const dismissFromScroll = () => {
      if (buttonMoved()) dismissMenuThen(() => {});
    };
    const handleScroll = dismissOnScroll ? dismissFromScroll : reposition;

    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("keydown", closeFromKeyboard);
    window.addEventListener("resize", reposition);
    // Capture sees both the Learning Space scrollport and window scrolling;
    // this listener exists only while this particular menu is open.
    window.addEventListener("scroll", handleScroll, true);

    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("keydown", closeFromKeyboard);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", handleScroll, true);
      if (repositionFrame) window.cancelAnimationFrame(repositionFrame);
    };
  }, [dismissMenuThen, dismissOnScroll, open, updateMenuPlacement]);

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    )
      return;

    const items = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)',
      ),
    ];
    if (!items.length) return;
    const activeItem =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('[role="menuitem"]')
        : null;
    const activeIndex = activeItem ? items.indexOf(activeItem) : -1;
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (Math.max(0, activeIndex) +
              (event.key === "ArrowDown" ? 1 : -1) +
              items.length) %
            items.length;
    event.preventDefault();
    items[nextIndex]?.focus({ preventScroll: true });
  };

  return (
    <>
      <div className={className} data-course-menu={dataMenu}>
        <button
          type="button"
          ref={menuButtonRef}
          className={`group/action relative tap-area isolate flex ${triggerClassName} items-center justify-center overflow-visible rounded-full text-(--text-secondary) focus-visible:outline-none!`}
          aria-label={ariaLabel}
          aria-haspopup="menu"
          aria-expanded={open}
          // For a `:has()` of what stands around it (DiscussionWorkspaceRow):
          // with `aria-expanded` in one, every menu and section of the app
          // that opened had the whole page restyled.
          data-course-menu-open={open || undefined}
          onPointerDown={(event) => {
            if (event.button === 0) {
              menuPointerInteractionRef.current = true;
              setMenuKeyboardFocus(false);
              setMenuPressPulse((pulse) => pulse + 1);
            }
          }}
          onPointerUp={() => {
            menuPointerInteractionRef.current = false;
          }}
          onPointerCancel={() => {
            menuPointerInteractionRef.current = false;
            setMenuPressPulse(0);
          }}
          onPointerLeave={() => setMenuPressPulse(0)}
          onFocus={(event) => {
            // Only a keyboard gets the standing focus ring. A touch focuses
            // the button after its pointer events are over, so "not
            // mid-press" alone would count a tap as keyboard focus and
            // leave the circle on; the browser's own verdict settles it.
            if (
              !menuPointerInteractionRef.current &&
              event.currentTarget.matches(":focus-visible")
            ) {
              setMenuKeyboardFocus(true);
            }
          }}
          onBlur={() => {
            menuPointerInteractionRef.current = false;
            setMenuKeyboardFocus(false);
          }}
          onKeyDown={(event) => {
            setMenuKeyboardFocus(true);
            if (!event.repeat && (event.key === "Enter" || event.key === " ")) {
              setMenuPressPulse((pulse) => pulse + 1);
            }
          }}
          onClick={() => {
            if (open) dismissMenuThen(() => {});
            else onOpenChange(true);
          }}
        >
          <span
            className={`relative z-10 flex ${triggerVisualClassName} items-center justify-center rounded-full text-(--text-secondary) transition-colors duration-150 group-hover/action:text-(--text) ${menuKeyboardFocus ? "text-(--text)" : ""}`}
          >
            <span
              key={menuPressPulse}
              className={`pointer-events-none absolute inset-0 z-0 rounded-full transition-colors duration-150 group-hover/action:bg-[color-mix(in_srgb,var(--text)_9%,var(--surface-strong))] group-active/action:bg-[color-mix(in_srgb,var(--text)_24%,var(--surface-strong))] ${menuKeyboardFocus ? "bg-[color-mix(in_srgb,var(--text)_16%,var(--surface-strong))]" : ""} ${menuPressPulse > 0 ? "course-menu-press-feedback motion-reduce:animate-none" : ""}`}
              aria-hidden="true"
              onAnimationEnd={() => setMenuPressPulse(0)}
            />
            <DotsThreeVertical
              className="relative z-10"
              size={24}
              weight="bold"
            />
          </span>
        </button>
      </div>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <CourseMenuDismissContext.Provider value={dismissMenuThen}>
            <div
              ref={menuRef}
              className={`fixed z-[1000000] w-59.5 max-w-[calc(100vw-1.5rem-var(--app-inset-left)-var(--app-inset-right))] overflow-y-auto overscroll-contain rounded-xl border border-(--border-strong) bg-(--surface) p-1.5 shadow-[0_20px_48px_rgba(0,0,0,0.38)] ${menuClassName}`.trim()}
              role="menu"
              aria-label={menuLabel}
              data-placement={`${menuVerticalPlacement}-${menuHorizontalPlacement}`}
              data-control-radius-menu
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={handleMenuKeyDown}
              style={
                {
                  left: menuPosition?.left ?? courseMenuViewportPadding,
                  top: menuPosition?.top ?? courseMenuViewportPadding,
                  maxHeight:
                    menuPosition?.maxHeight ??
                    `calc(100vh - ${courseMenuViewportPadding * 2}px)`,
                  visibility: menuPosition ? "visible" : "hidden",
                  pointerEvents: menuPosition ? undefined : "none",
                } as CSSProperties
              }
            >
              {children}
            </div>
          </CourseMenuDismissContext.Provider>,
          document.body,
        )}
    </>
  );
}
