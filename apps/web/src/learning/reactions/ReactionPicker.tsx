import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { DiscussionReactionType } from "@veolms/contracts";
import { REACTION_CONFIGS, REACTION_TYPES } from "./reactionConstants";
import { ReactionIcon } from "./ReactionIcon";
import { screenBox } from "../../shell/readAppInsets";

const ROW_WIDTH = 278;
const ROW_HEIGHT = 54;
/** Over the row: the grown reaction and its name. */
const ROOM_ABOVE = 48;

interface ReactionPickerProps {
  anchorRef: RefObject<HTMLElement | null>;
  rowRef: RefObject<HTMLDivElement | null>;
  currentReaction?: DiscussionReactionType | null;
  /** The reaction under the mouse, the sliding finger or the focus. */
  pointedAt: DiscussionReactionType | null;
  onPoint: (reaction: DiscussionReactionType | null) => void;
  onSelect: (reaction: DiscussionReactionType) => void;
  onClose: () => void;
  autoFocusFirst?: boolean;
}

/**
 * The row of reactions over a like button. The one pointed at grows out of
 * the row with its name over it, and the others make room for it.
 */
export function ReactionPicker({
  anchorRef,
  rowRef,
  currentReaction,
  pointedAt,
  onPoint,
  onSelect,
  onClose,
  autoFocusFirst = false,
}: ReactionPickerProps) {
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(
    null,
  );

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();

    // 8 px from the window's edges and clear of the safe areas.
    const box = screenBox(8);

    let top = rect.top - ROW_HEIGHT - 8;
    if (top < box.top + ROOM_ABOVE) top = rect.bottom + 8;
    top = Math.max(box.top, Math.min(top, box.bottom - ROW_HEIGHT));

    const maxLeft = Math.max(box.left, box.right - ROW_WIDTH);
    const left = Math.max(box.left, Math.min(rect.left, maxLeft));

    setCoords({ top, left });
  }, [anchorRef]);

  useLayoutEffect(() => {
    updatePosition();
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [updatePosition]);

  useEffect(() => {
    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        rowRef.current?.contains(target) ||
        anchorRef.current?.contains(target)
      ) {
        return;
      }
      onClose();
    }
    window.addEventListener("pointerdown", handlePointerDown, true);
    return () =>
      window.removeEventListener("pointerdown", handlePointerDown, true);
  }, [anchorRef, onClose, rowRef]);

  const placed = coords !== null;
  useEffect(() => {
    if (autoFocusFirst && placed) {
      rowRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    }
  }, [autoFocusFirst, placed, rowRef]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        // The row closes, not the drawer or dialog it is in.
        e.stopPropagation();
        onClose();
        anchorRef.current?.focus({ preventScroll: true });
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const buttons = Array.from(
          rowRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [],
        );
        const activeIndex = buttons.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        if (activeIndex < 0) return;
        e.preventDefault();
        const step = e.key === "ArrowRight" ? 1 : -1;
        buttons[
          (activeIndex + step + buttons.length) % buttons.length
        ]?.focus();
      }
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [anchorRef, onClose, rowRef]);

  if (typeof document === "undefined" || !coords) return null;

  const pointedIndex = pointedAt ? REACTION_TYPES.indexOf(pointedAt) : -1;

  return createPortal(
    <div
      ref={rowRef}
      role="toolbar"
      aria-label="Reactions"
      data-reaction-picker
      style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
      className="fixed z-1000 flex animate-in touch-manipulation items-center rounded-full border border-[color-mix(in_srgb,var(--text)_14%,transparent)] bg-[color-mix(in_srgb,var(--text)_7%,var(--surface))] px-1.5 py-1 shadow-xl duration-150 select-none fade-in zoom-in-95 slide-in-from-bottom-2 [-webkit-touch-callout:none] motion-reduce:animate-none"
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") onPoint(null);
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {REACTION_TYPES.map((type, index) => {
        const { label } = REACTION_CONFIGS[type];
        const isPointed = index === pointedIndex;
        const transform = isPointed
          ? "translateY(-4px) scale(1.65)"
          : pointedIndex >= 0
            ? `translateX(${index < pointedIndex ? -6 : 6}px) scale(0.84)`
            : undefined;

        return (
          <button
            key={type}
            type="button"
            aria-label={label}
            aria-pressed={currentReaction === type}
            data-reaction={type}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") onPoint(type);
            }}
            onFocus={() => onPoint(type)}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(type);
            }}
            className={`relative flex size-11 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-(--accent) ${isPointed ? "z-10" : ""}`}
          >
            <span
              className="flex origin-bottom animate-in transition-transform duration-200 ease-[cubic-bezier(0.2,0.9,0.3,1.2)] fade-in fill-mode-backwards slide-in-from-bottom-4 motion-reduce:animate-none motion-reduce:transition-none"
              style={{ transform, animationDelay: `${index * 22}ms` }}
            >
              <ReactionIcon type={type} size={38} />
            </span>

            {currentReaction === type && !isPointed && (
              <span className="absolute -bottom-0.5 size-1 rounded-full bg-(--text)" />
            )}

            {isPointed && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-[calc(100%+30px)] left-1/2 -translate-x-1/2 animate-in rounded-full bg-black/85 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-white duration-150 fade-in motion-reduce:animate-none"
              >
                {label}
              </span>
            )}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
