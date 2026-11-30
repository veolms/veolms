import { Node } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { NOTE_GAPS } from "@veolms/contracts";
import { columnWidths, TIPTAP_NODE as N } from "@veolms/lesson-notes";
import {
  checkedAttributes,
  readNoteAttrs,
  writeNoteAttrs,
} from "./clipboardAttributes";
import {
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

/** Equal shares for `count` columns. */
export function equalWidths(count: number): number[] {
  return columnWidths(Array.from({ length: count }, () => 1));
}

/** The stored widths when they fit the columns, else equal shares. */
export function widthsOf(stored: unknown, count: number): number[] {
  return Array.isArray(stored) && stored.length === count
    ? (stored as number[])
    : equalWidths(count);
}

/** The narrowest a column may be dragged to (as the importer allows). */
const MIN_WIDTH = 0.05;

function ColumnsView({ node, updateAttributes }: ReactNodeViewProps) {
  const count = node.childCount;
  const stored = widthsOf(node.attrs.widths, count);
  const [dragged, setDragged] = useState<number[] | null>(null);
  const widths = dragged ?? stored;
  const gap = Number(node.attrs.gap) || 0;
  const reverse = node.attrs.stackOrder === "reverse";
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  // Where the line between column `index` and the next sits: the widths
  // share what the gaps leave, like the reader's flex columns.
  const dividerLeft = (index: number) => {
    const before = widths.slice(0, index + 1).reduce((sum, w) => sum + w, 0);
    return `calc(${before} * (100% - ${(count - 1) * gap}px) + ${index * gap + gap / 2}px)`;
  };

  const startDrag = (index: number, event: ReactPointerEvent) => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    event.preventDefault();
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const rect = wrapper.getBoundingClientRect();
    const free = rect.width - (count - 1) * gap;
    const start = [...widths];
    const before = start.slice(0, index).reduce((sum, w) => sum + w, 0);
    const pair = start[index]! + start[index + 1]!;
    let latest = start;

    const move = (moveEvent: PointerEvent) => {
      const x = moveEvent.clientX - rect.left - index * gap - gap / 2;
      const left = Math.min(
        pair - MIN_WIDTH,
        Math.max(MIN_WIDTH, x / free - before),
      );
      latest = [...start];
      latest[index] = left;
      latest[index + 1] = pair - left;
      setDragged(latest);
    };
    const end = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
      setDragged(null);
      updateAttributes({ widths: columnWidths(latest) });
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
  };

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      className="@container relative my-1 min-w-0"
      style={
        {
          "--note-columns": widths.map((width) => `${width}fr`).join(" "),
          "--note-columns-gap": `${gap}px`,
        } as CSSProperties
      }
    >
      <NodeViewContent
        className={`[&>div]:flex ${reverse ? "[&>div]:flex-col-reverse" : "[&>div]:flex-col"} [&>div]:gap-(--note-columns-gap) @xl:[&>div]:grid @xl:[&>div]:[grid-template-columns:var(--note-columns)]`}
      />
      {widths.slice(0, -1).map((_, index) => (
        <span
          key={index}
          contentEditable={false}
          role="separator"
          aria-orientation="vertical"
          aria-label={`Width of column ${index + 1}`}
          aria-valuenow={Math.round(widths[index]! * 100)}
          onPointerDown={(event) => startDrag(index, event)}
          className="group/divider absolute inset-y-0 z-10 hidden w-3 -translate-x-1/2 cursor-col-resize touch-none @xl:block"
          style={{ left: dividerLeft(index) }}
        >
          <span className="absolute inset-y-1 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-transparent transition-colors group-hover/divider:bg-(--accent)" />
        </span>
      ))}
    </NodeViewWrapper>
  );
}

/**
 * Columns' attributes from their HTML: only what the note would hold.
 * Widths count only when there is one per column and they sum to 1.
 */
function checkColumns(element: HTMLElement, attrs: Record<string, unknown>) {
  const count = element.querySelectorAll(":scope > [data-note-column]").length;
  const widths = attrs.widths;
  const widthsHold =
    Array.isArray(widths) &&
    widths.length === count &&
    widths.every(
      (width) => typeof width === "number" && width > 0 && width < 1,
    ) &&
    Math.abs(
      widths.reduce((sum: number, width: number) => sum + width, 0) - 1,
    ) <= 0.001;
  return {
    ...(widthsHold ? { widths } : {}),
    ...((NOTE_GAPS as readonly unknown[]).includes(attrs.gap)
      ? { gap: attrs.gap }
      : {}),
    ...(attrs.stackOrder === "normal" || attrs.stackOrder === "reverse"
      ? { stackOrder: attrs.stackOrder }
      : {}),
  };
}

/** Columns side by side, 2 to 5, at stored widths that sum to 1. */
export const Columns = Node.create({
  name: N.columns,
  group: "block",
  content: `${N.column}{2,5}`,
  defining: true,
  isolating: true,
  addAttributes() {
    return checkedAttributes({
      widths: null,
      gap: 16,
      stackOrder: "normal",
    });
  },
  parseHTML() {
    return [
      {
        tag: "div[data-note-columns]",
        getAttrs: (element) => checkColumns(element, readNoteAttrs(element)),
      },
    ];
  },
  renderHTML({ node }) {
    return [
      "div",
      { "data-note-columns": "", ...writeNoteAttrs(node.attrs) },
      0,
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ColumnsView);
  },
});

/** One column; it holds blocks like the page does. */
export const Column = Node.create({
  name: N.column,
  content: "block+",
  isolating: true,
  parseHTML() {
    return [{ tag: "div[data-note-column]" }];
  },
  renderHTML() {
    return [
      "div",
      {
        "data-note-column": "",
        class: "flex min-w-0 flex-col gap-1.5",
      },
      0,
    ];
  },
});
