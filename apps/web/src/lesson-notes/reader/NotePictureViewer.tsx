import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { MagnifyingGlassMinusIcon as MagnifyingGlassMinus } from "@phosphor-icons/react/MagnifyingGlassMinus";
import { MagnifyingGlassPlusIcon as MagnifyingGlassPlus } from "@phosphor-icons/react/MagnifyingGlassPlus";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePhotoZoom } from "../../components/photo-viewer/usePhotoZoom";
import { useViewerSwipe } from "../../components/photo-viewer/useViewerSwipe";
import { useBackDismiss } from "../../navigation/useBackDismiss";
import type { NotePicture } from "./notePictures";
import { FullScreenLayer } from "../../components/layers/FullScreenLayer";

const BAR_BUTTON_CLASS =
  "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-white transition-colors hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent";
/**
 * Dark and round, so they show on a white diagram as on a dark one. On a
 * phone they sit at the foot of the picture's space, where a wide picture
 * leaves room, rather than over its middle.
 */
const ARROW_CLASS =
  "absolute bottom-2 z-10 inline-flex size-11 cursor-pointer sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 items-center justify-center rounded-full border-0 bg-[#2a2b2e]/90 text-white shadow-md transition-colors hover:bg-[#3a3b3f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
/** Keys that would scroll the lesson behind the viewer. */
const PAGE_SCROLL_KEYS = new Set([" ", "PageUp", "PageDown", "Home", "End"]);

function BarButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      className={BAR_BUTTON_CLASS}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/**
 * A note's pictures full screen: the picture as large as fits, its caption
 * under it, and a bar with "n of N", zoom out, zoom in and Close. Zoom with
 * the buttons, + and -, Ctrl + wheel, a pinch, the wheel once zoomed, or a
 * double click / double tap; drag a zoomed picture to look around
 * (`usePhotoZoom`). ‹ ›, ← / → or a swipe move between the note's pictures.
 * Esc, Close, Back or a click beside the picture closes it, and focus goes
 * back to the picture shown last, in the note.
 *
 * The picture is the note's own `<img>` address, so an SVG keeps moving and
 * is never put into the page as markup.
 */
export function NotePictureViewer({
  pictures,
  index,
  onIndex,
  onClose,
}: {
  pictures: readonly NotePicture[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  useBackDismiss({ open: true, onDismiss: onClose });
  const picture = pictures[index];
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const slideRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLDivElement>(null);
  const zoom = usePhotoZoom(stageRef, photoRef, `${index}:${picture?.src}`, {
    wheelZoomsWhenZoomed: true,
  });
  const captionRef = useRef<HTMLParagraphElement>(null);
  const canPrevious = index > 0;
  const canNext = index < pictures.length - 1;

  // The latest of each, for the key handler, a swipe and the way out.
  const latest = useRef({ index, pictures, zoom, onIndex, onClose });
  useEffect(() => {
    latest.current = { index, pictures, zoom, onIndex, onClose };
  });
  // A swipe lands a moment after the finger lifts: it steps from the
  // picture shown then, so ← / → pressed meanwhile are not undone.
  const step = (by: -1 | 1) => {
    const now = latest.current;
    const next = now.index + by;
    if (next >= 0 && next < now.pictures.length) now.onIndex(next);
  };
  useViewerSwipe(stageRef, slideRef, {
    canPrevious,
    canNext,
    onPrevious: () => step(-1),
    onNext: () => step(1),
    isZoomed: zoom.isZoomed,
  });

  useEffect(() => {
    // First, and only: Esc closes the viewer, not a panel behind it.
    const onKey = (event: KeyboardEvent) => {
      const viewer = rootRef.current;
      const target = event.target instanceof Element ? event.target : null;
      if (target && target !== document.body && !viewer?.contains(target)) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const now = latest.current;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        now.onClose();
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        now.zoom.zoomIn();
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        now.zoom.zoomOut();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        if (now.index < now.pictures.length - 1) now.onIndex(now.index + 1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (now.index > 0) now.onIndex(now.index - 1);
      } else if (
        PAGE_SCROLL_KEYS.has(event.key) &&
        !(target instanceof HTMLButtonElement)
      ) {
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // The lesson behind never scrolls under the viewer. A long caption
  // scrolls itself (`overscroll-contain` keeps that from reaching the page).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const stop = (event: WheelEvent) => {
      const caption = captionRef.current;
      if (
        caption &&
        event.target instanceof Node &&
        caption.contains(event.target) &&
        caption.scrollHeight > caption.clientHeight
      ) {
        return;
      }
      event.preventDefault();
    };
    root.addEventListener("wheel", stop, { passive: false });
    return () => root.removeEventListener("wheel", stop);
  }, []);

  // Focus moves into the viewer, and back to the note's picture once it
  // closes: the one opened, or the one shown last, brought into view.
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
    const opened = latest.current.index;
    return () => {
      const { index: last, pictures: shown } = latest.current;
      const trigger = shown[last]?.trigger;
      if (trigger?.isConnected) {
        trigger.focus({ preventScroll: last === opened });
      }
    };
  }, []);

  // ‹ or › goes when the first or last picture is reached: if it had focus,
  // focus stays in the viewer rather than dropping to the page.
  useEffect(() => {
    const root = rootRef.current;
    if (root && !root.contains(document.activeElement)) {
      root.focus({ preventScroll: true });
    }
  }, [index]);

  if (!picture) return null;

  const counter =
    pictures.length > 1 ? `${index + 1} of ${pictures.length}` : null;

  return createPortal(
    <FullScreenLayer
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={picture.name || "Picture"}
      tabIndex={-1}
      // The top bar and the caption clear the status bar and the home
      // indicator themselves (max of their own padding and the inset).
      insets="sides"
      // A lesson player behind (a note posted in the lesson's discussion)
      // leaves the viewer's keys alone: ← / → move pictures, not the video.
      data-video-player-shortcuts-off=""
      className="z-1400 touch-none bg-black/95 text-white outline-none animate-in fade-in duration-150 motion-reduce:animate-none"
      onClick={onClose}
      onKeyDown={(event) => {
        // Tab stays among the viewer's own buttons.
        if (event.key !== "Tab") return;
        const buttons = [
          ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ),
        ];
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        if (!first || !last) return;
        const active = document.activeElement;
        if (
          event.shiftKey &&
          (active === first || !buttons.includes(active as HTMLButtonElement))
        ) {
          event.preventDefault();
          last.focus();
        } else if (
          !event.shiftKey &&
          (active === last || !buttons.includes(active as HTMLButtonElement))
        ) {
          event.preventDefault();
          first.focus();
        }
      }}
    >
      <div
        className="flex shrink-0 items-center gap-2 pt-[max(0.5rem,var(--app-inset-top))] pr-2 pb-2 pl-4 sm:pr-3 sm:pl-5"
        onClick={(event) => event.stopPropagation()}
      >
        <p
          className="m-0 min-w-0 flex-1 truncate text-sm font-medium text-white/75"
          aria-live="polite"
        >
          {counter}
        </p>
        <div
          role="toolbar"
          aria-label="Picture"
          className="flex shrink-0 items-center gap-0.5"
        >
          <BarButton
            label="Zoom out"
            onClick={zoom.zoomOut}
            disabled={!zoom.canZoomOut}
          >
            <MagnifyingGlassMinus size={24} />
          </BarButton>
          <BarButton
            label="Zoom in"
            onClick={zoom.zoomIn}
            disabled={!zoom.canZoomIn}
          >
            <MagnifyingGlassPlus size={24} />
          </BarButton>
          <BarButton label="Close" onClick={onClose}>
            <X size={24} />
          </BarButton>
        </div>
      </div>
      <div
        ref={stageRef}
        // With no caption below it, the stage itself stops above the home
        // indicator (margin: its arrows are placed in its padding box).
        className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden ${picture.caption ? "" : "mb-(--app-inset-bottom)"}`}
      >
        {canPrevious ? (
          <button
            type="button"
            className={`${ARROW_CLASS} left-2 sm:left-4`}
            aria-label="Previous picture"
            onClick={(event) => {
              event.stopPropagation();
              onIndex(index - 1);
            }}
          >
            <CaretLeft size={24} />
          </button>
        ) : null}
        <div
          ref={slideRef}
          // On a phone the arrows sit under the picture: room is kept there.
          className={`size-full px-3 sm:px-16 sm:pb-6 ${pictures.length > 1 ? "pb-15" : "pb-3"}`}
        >
          <div
            ref={photoRef}
            key={picture.src}
            className="flex size-full items-center justify-center [container-type:size]"
            // A click on the picture stays here; one beside it closes.
            onClick={(event) => {
              if (event.target !== event.currentTarget) event.stopPropagation();
            }}
          >
            <img
              src={picture.src}
              alt={picture.name}
              draggable={false}
              decoding="sync"
              className="block h-auto max-w-none select-none animate-in fade-in zoom-in-95 duration-150 motion-reduce:animate-none"
              style={{
                aspectRatio: picture.ratio,
                width:
                  picture.maxWidth === null
                    ? `min(100cqw, ${picture.ratio} * 100cqh)`
                    : `min(100cqw, ${picture.ratio} * 100cqh, ${picture.maxWidth}px)`,
              }}
            />
          </div>
        </div>
        {canNext ? (
          <button
            type="button"
            className={`${ARROW_CLASS} right-2 sm:right-4`}
            aria-label="Next picture"
            onClick={(event) => {
              event.stopPropagation();
              onIndex(index + 1);
            }}
          >
            <CaretRight size={24} />
          </button>
        ) : null}
      </div>
      {picture.caption ? (
        // The home indicator's room sits below the scrolling caption, so its
        // text never scrolls into it (0 where the screen has none). A tap on
        // the caption or that room does not close the viewer.
        <div
          className="shrink-0 pb-(--app-inset-bottom)"
          onClick={(event) => event.stopPropagation()}
        >
          <p
            ref={captionRef}
            className="m-0 max-h-24 touch-pan-y overflow-y-auto overscroll-contain px-4 pb-3 text-center text-[0.92rem] leading-snug break-words text-white/88"
          >
            {picture.caption}
          </p>
        </div>
      ) : null}
    </FullScreenLayer>,
    document.body,
  );
}
