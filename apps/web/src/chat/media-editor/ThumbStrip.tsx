import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { MusicNotesIcon as MusicNotes } from "@phosphor-icons/react/MusicNotes";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { ScissorsIcon as Scissors } from "@phosphor-icons/react/Scissors";
import { XIcon as X } from "@phosphor-icons/react/X";
import { hasVideoEdits } from "@veolms/image-editor";
import { useEffect, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { useHaptics } from "../../native-bridge";
import type { OutgoingFile } from "../../services/chat";
import { useMediaEdits } from "../../store/chatMediaEdits.store";
import { hideScrollbar } from "./controls";
import { useEditedPreview } from "./useImageEdits";

/** What a thumbnail shows: the photo as edited, or the kind of file. */
function ThumbPicture({ file }: { file: OutgoingFile }) {
  const edited = useEditedPreview(file);
  const { video } = useMediaEdits(file.localId);
  if (file.kind === "image" && file.previewUrl) {
    return (
      <img
        src={edited ?? file.previewUrl}
        alt=""
        draggable={false}
        className="pointer-events-none size-full object-cover"
      />
    );
  }
  if (file.kind === "video" && file.previewUrl) {
    return (
      <span className="relative block size-full">
        <video
          src={file.previewUrl}
          muted
          className="pointer-events-none size-full object-cover"
        />
        {hasVideoEdits(video?.present) ? (
          <span className="absolute bottom-0.5 right-0.5 inline-flex size-4 items-center justify-center rounded-full bg-black/65 text-white">
            <Scissors size={10} weight="bold" aria-hidden="true" />
          </span>
        ) : null}
      </span>
    );
  }
  return file.kind === "audio" ? (
    <MusicNotes size={22} />
  ) : (
    <FileText size={22} />
  );
}

/**
 * The picked files in the order they are sent: tap to show one, drag (or
 * Alt + arrow keys) to reorder, the cross to leave one out, "+" for more.
 */
export function ThumbStrip({
  files,
  activeId,
  canAdd,
  onShow,
  onRemove,
  onReorder,
  onAddMore,
}: {
  files: OutgoingFile[];
  activeId: string;
  canAdd: boolean;
  onShow: (localId: string) => void;
  onRemove: (localId: string) => void;
  /** Move a file in the order they are sent (drag a thumbnail). */
  onReorder: (from: number, to: number) => void;
  onAddMore: () => void;
}) {
  // Drag a thumbnail to change the order they are sent in: at once with a
  // mouse, after a short hold on a touch screen (a swipe still scrolls).
  const stripRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    x: number;
    pointerId: number;
    started: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const [dragging, setDragging] = useState<{ id: string; dx: number } | null>(
    null,
  );
  const haptic = useHaptics();
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    // Held on a phone: the finger moves the thumbnail, not the page.
    const stopScroll = (event: TouchEvent) => {
      if (drag.current?.started) event.preventDefault();
    };
    strip.addEventListener("touchmove", stopScroll, { passive: false });
    return () => strip.removeEventListener("touchmove", stopScroll);
  }, []);

  // The one shown stays in sight, without moving anything else.
  useEffect(() => {
    const strip = stripRef.current;
    const thumb = strip?.querySelector<HTMLElement>(
      `[data-thumb="${CSS.escape(activeId)}"]`,
    );
    if (!strip || !thumb) return;
    const left = thumb.offsetLeft - 40;
    const right = thumb.offsetLeft + thumb.offsetWidth + 40;
    if (left < strip.scrollLeft) strip.scrollTo({ left, behavior: "smooth" });
    else if (right > strip.scrollLeft + strip.clientWidth) {
      strip.scrollTo({ left: right - strip.clientWidth, behavior: "smooth" });
    }
  }, [activeId]);

  /** Where a dragged file lands: after every other file it passed. */
  function targetIndex(clientX: number, draggedId: string): number {
    const others = [
      ...(stripRef.current?.querySelectorAll<HTMLElement>("[data-thumb]") ??
        []),
    ].filter((thumb) => thumb.dataset.thumb !== draggedId);
    return others.filter((thumb) => {
      const box = thumb.getBoundingClientRect();
      return box.left + box.width / 2 < clientX;
    }).length;
  }

  function endDrag(clientX: number | null) {
    const current = drag.current;
    drag.current = null;
    if (current?.timer) clearTimeout(current.timer);
    setDragging(null);
    if (!current?.started || clientX === null) return;
    const from = files.findIndex((f) => f.localId === current.id);
    const to = targetIndex(clientX, current.id);
    if (from >= 0 && to !== from) onReorder(from, to);
  }

  return (
    <div
      ref={stripRef}
      // Centred, yet the first stays reachable when they overflow.
      className={cn(
        "relative flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-x-contain px-1 py-2",
        hideScrollbar,
      )}
    >
      <span aria-hidden="true" className="m-auto" />
      {files.map((file, index) => (
        <div
          key={file.localId}
          data-thumb={file.localId}
          className={cn(
            "group/thumb relative shrink-0 select-none",
            dragging?.id === file.localId &&
              "z-10 scale-110 opacity-90 shadow-lg",
          )}
          style={
            dragging?.id === file.localId
              ? { transform: `translateX(${dragging.dx}px) scale(1.1)` }
              : undefined
          }
          onPointerDown={(event) => {
            if (files.length < 2 || event.button !== 0) return;
            const start = {
              id: file.localId,
              x: event.clientX,
              pointerId: event.pointerId,
              started: false,
              timer: null as ReturnType<typeof setTimeout> | null,
            };
            if (event.pointerType === "touch") {
              start.timer = setTimeout(() => {
                start.started = true;
                haptic("drag-start", 10);
                setDragging({ id: file.localId, dx: 0 });
              }, 260);
            }
            drag.current = start;
          }}
          onPointerMove={(event) => {
            const current = drag.current;
            if (!current || current.pointerId !== event.pointerId) return;
            const dx = event.clientX - current.x;
            if (!current.started) {
              if (event.pointerType === "touch") {
                // Moved before the hold ended: it's a scroll.
                if (Math.abs(dx) > 8) endDrag(null);
                return;
              }
              if (Math.abs(dx) < 6) return;
              current.started = true;
              try {
                event.currentTarget.setPointerCapture(event.pointerId);
              } catch {
                // Pointer already gone: the move still counts.
              }
            }
            setDragging({ id: current.id, dx });
          }}
          onPointerUp={(event) => endDrag(event.clientX)}
          onPointerCancel={() => endDrag(null)}
          // The browser would drag the picture itself (and cancel ours).
          onDragStart={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            // Alt + ← / → moves the file, for the keyboard.
            if (!event.altKey) return;
            if (event.key === "ArrowLeft" && index > 0) {
              event.preventDefault();
              onReorder(index, index - 1);
            } else if (event.key === "ArrowRight" && index < files.length - 1) {
              event.preventDefault();
              onReorder(index, index + 1);
            }
          }}
        >
          {files.length > 1 ? (
            <span
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute bottom-0.5 left-1 z-10 text-[0.65rem] font-bold",
                // White over a picture; the text colour on a plain file tile.
                (file.kind === "image" || file.kind === "video") &&
                  file.previewUrl
                  ? "text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.7)]"
                  : "text-(--text)",
              )}
            >
              {index + 1}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => {
              if (!dragging) onShow(file.localId);
            }}
            aria-label={`Show ${file.name}, ${index + 1} of ${files.length}${files.length > 1 ? ". Drag, or Alt + arrow keys, to reorder" : ""}`}
            aria-current={file.localId === activeId ? "true" : undefined}
            className={cn(
              "flex size-13 cursor-pointer items-center justify-center overflow-hidden rounded-lg border-2 border-solid bg-(--chat-in) p-0 text-(--muted) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)",
              file.localId === activeId
                ? "border-(--accent)"
                : "border-transparent opacity-80 hover:opacity-100",
            )}
          >
            <ThumbPicture file={file} />
          </button>
          <button
            type="button"
            onClick={() => onRemove(file.localId)}
            aria-label={`Remove ${file.name}`}
            className="absolute -top-1.5 -right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-full border-0 bg-(--text) p-0 text-(--chat-bg) opacity-0 shadow transition-opacity group-hover/thumb:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          >
            <X size={11} weight="bold" />
          </button>
        </div>
      ))}
      {canAdd ? (
        <button
          type="button"
          onClick={onAddMore}
          aria-label="Add more files"
          title="Add more"
          className="flex size-13 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-solid border-(--chat-line-strong) bg-transparent text-(--muted) hover:bg-(--chat-hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          <Plus size={22} />
        </button>
      ) : null}
      <span aria-hidden="true" className="m-auto" />
    </div>
  );
}
