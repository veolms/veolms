/**
 * Dragging one item of a list into a new place, with a mouse, a pen or a
 * finger (pointer events; no drag-and-drop library). Used for sections on
 * the page, rows of the Layers list and items inside a section.
 *
 * The drag starts once the pointer has moved a few pixels from the handle,
 * so a click on the handle stays a click. While dragging, a line shows
 * where the item will land, and the list scrolls when the pointer nears
 * its top or bottom edge. Escape puts everything back.
 */

/** How far the pointer moves before a press becomes a drag. */
const START_PX = 4;
/** The band at the top and bottom of the view that scrolls the list. */
const EDGE_PX = 56;

export interface ListDragItem {
  id: string;
  element: HTMLElement;
}

export interface ListDragOptions {
  /** The document the pointer moves in (the page's own frame, or the app). */
  doc: Document;
  pointerId: number;
  startX: number;
  startY: number;
  draggedId: string;
  /** The items in the order they are shown, read as the drag goes. */
  items: () => ListDragItem[];
  /** What scrolls near the edges; the document's window when left out. */
  scrollBox?: HTMLElement | null;
  /** Where it was dropped: before this item, or at the end (null). */
  onDrop: (beforeId: string | null) => void;
  /** After a drop or a cancel. */
  onEnd?: () => void;
}

/**
 * Starts following a press on a drag handle. Returns a function that
 * stops it (for an unmount in the middle of a drag).
 */
export function startListDrag(options: ListDragOptions): () => void {
  const { doc } = options;
  const view = doc.defaultView;
  let started = false;
  let lastY = options.startY;
  let beforeId: string | null | undefined;
  let frame = 0;
  const indicator = doc.createElement("div");
  indicator.setAttribute("aria-hidden", "true");
  indicator.style.cssText =
    "position:fixed;z-index:2147483000;height:3px;border-radius:3px;pointer-events:none;background:var(--ed-accent,var(--accent,#6366f1));box-shadow:0 0 0 3px color-mix(in srgb,var(--ed-accent,var(--accent,#6366f1)) 25%,transparent);display:none";

  const dragged = () =>
    options.items().find((item) => item.id === options.draggedId)?.element;

  /** The gap the pointer is over: before the first item whose middle is lower. */
  function place(y: number) {
    const items = options.items();
    if (items.length === 0) return;
    let target: ListDragItem | null = null;
    for (const item of items) {
      const box = item.element.getBoundingClientRect();
      if (y < box.top + box.height / 2) {
        target = item;
        break;
      }
    }
    const last = items[items.length - 1]!.element.getBoundingClientRect();
    const first = items[0]!.element.getBoundingClientRect();
    const box = target ? target.element.getBoundingClientRect() : null;
    const lineY = box ? box.top - 2 : last.bottom - 1;
    indicator.style.display = "block";
    indicator.style.top = `${Math.round(lineY)}px`;
    indicator.style.left = `${Math.round(first.left + 4)}px`;
    indicator.style.width = `${Math.round(first.width - 8)}px`;
    beforeId = target ? target.id : null;
  }

  function scrollStep() {
    frame = 0;
    if (!started || !view) return;
    const box = options.scrollBox;
    const top = box ? box.getBoundingClientRect().top : 0;
    const bottom = box ? box.getBoundingClientRect().bottom : view.innerHeight;
    const speed =
      lastY < top + EDGE_PX
        ? -Math.ceil((top + EDGE_PX - lastY) / 6)
        : lastY > bottom - EDGE_PX
          ? Math.ceil((lastY - (bottom - EDGE_PX)) / 6)
          : 0;
    if (speed !== 0) {
      if (box) box.scrollTop += speed;
      else view.scrollBy(0, speed);
      place(lastY);
      frame = view.requestAnimationFrame(scrollStep);
    }
  }

  function begin() {
    started = true;
    doc.body.appendChild(indicator);
    const element = dragged();
    if (element) element.style.opacity = "0.45";
    doc.documentElement.style.cursor = "grabbing";
  }

  function stop() {
    doc.removeEventListener("pointermove", move);
    doc.removeEventListener("pointerup", up);
    doc.removeEventListener("pointercancel", cancel);
    doc.removeEventListener("keydown", key, true);
    doc.removeEventListener("touchmove", holdStill);
    if (frame && view) view.cancelAnimationFrame(frame);
    indicator.remove();
    const element = dragged();
    if (element) element.style.opacity = "";
    doc.documentElement.style.cursor = "";
  }

  function move(event: PointerEvent) {
    if (event.pointerId !== options.pointerId) return;
    lastY = event.clientY;
    if (!started) {
      if (
        Math.hypot(
          event.clientX - options.startX,
          event.clientY - options.startY,
        ) < START_PX
      ) {
        return;
      }
      begin();
    }
    event.preventDefault();
    place(event.clientY);
    if (!frame && view) frame = view.requestAnimationFrame(scrollStep);
  }

  function up(event: PointerEvent) {
    if (event.pointerId !== options.pointerId) return;
    const wasStarted = started;
    stop();
    if (
      wasStarted &&
      beforeId !== undefined &&
      beforeId !== options.draggedId
    ) {
      // A click right after a drop is not a click on what it lands on.
      doc.addEventListener(
        "click",
        (click) => {
          click.preventDefault();
          click.stopPropagation();
        },
        { capture: true, once: true },
      );
      options.onDrop(beforeId);
    }
    options.onEnd?.();
  }

  function cancel(event: Event) {
    if (event instanceof PointerEvent && event.pointerId !== options.pointerId)
      return;
    stop();
    options.onEnd?.();
  }

  function key(event: KeyboardEvent) {
    if (event.key === "Escape" && started) {
      event.preventDefault();
      event.stopPropagation();
      cancel(event);
    }
  }

  function holdStill(event: TouchEvent) {
    if (started && event.cancelable) event.preventDefault();
  }

  doc.addEventListener("pointermove", move);
  doc.addEventListener("pointerup", up);
  doc.addEventListener("pointercancel", cancel);
  doc.addEventListener("keydown", key, true);
  doc.addEventListener("touchmove", holdStill, { passive: false });
  return () => {
    stop();
  };
}

/**
 * The index a list's `move` takes, for an item dropped before `beforeId`
 * (or at the end), in a list in its stored order.
 */
export function indexForDrop(
  ids: readonly string[],
  draggedId: string,
  beforeId: string | null,
): number {
  const from = ids.indexOf(draggedId);
  const before = beforeId === null ? ids.length : ids.indexOf(beforeId);
  if (from < 0 || before < 0) return from;
  return before > from ? before - 1 : before;
}

/** The list with `draggedId` moved before `beforeId` (or to the end). */
export function reorderForDrop<Item extends { id?: unknown }>(
  list: readonly Item[],
  draggedId: string,
  beforeId: string | null,
): Item[] {
  const ids = list.map((item) => String(item.id));
  const to = indexForDrop(ids, draggedId, beforeId);
  const from = ids.indexOf(draggedId);
  if (from < 0 || to === from) return [...list];
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}
