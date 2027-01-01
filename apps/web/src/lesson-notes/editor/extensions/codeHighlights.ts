import type { EditorView } from "@tiptap/pm/view";
import { LAB_CODE_COLOURS } from "../../../components/code/labCodePalette";
import type { HighlightedToken } from "../../../components/code/shikiTokens";
import { realign } from "./codeLines";

/**
 * Code colours drawn with the CSS Custom Highlight API: live DOM ranges
 * over the code's text, one `Highlight` per colour. Unlike ProseMirror
 * decorations they add nothing to the editor's DOM (decorations cost
 * ~600ms per key on 2,000 lines). The browser's cost per key grows with
 * the ranges in the text being typed into, so only the lines on screen,
 * and a margin, are painted (`BlockPaint.from`/`to`). Browsers without the
 * API show plain code.
 *
 * Plain-CSS exception: each colour needs a `::highlight(name)` rule, and
 * the colours are only known when Shiki returns them, so the rules go into
 * one stylesheet made here on first use. Tailwind cannot write rules for
 * names and colours that are not in the source. Only Shiki theme colours
 * (`#rrggbb`) and the labs' own colours (`LAB_CODE_COLOURS`, by name) ever
 * reach it.
 */

const SHIKI_COLOUR = /^#[0-9a-f]{3,8}$/i;
/** The labs' colours are CSS, not hex: each gets a rule named after it. */
const LAB_COLOUR_NAMES = new Map<string, string>(
  Object.entries(LAB_CODE_COLOURS).map(([name, colour]) => [colour, name]),
);
const byColour = new Map<string, Highlight>();
let sheet: CSSStyleSheet | null = null;

export function codeHighlightsSupported() {
  return (
    typeof CSS !== "undefined" &&
    "highlights" in CSS &&
    typeof Highlight === "function"
  );
}

/** The page-wide highlight for a colour; every editor adds its own ranges. */
function highlightFor(colour: string) {
  const labName = LAB_COLOUR_NAMES.get(colour);
  if (!labName && !SHIKI_COLOUR.test(colour)) return null;
  const key = labName ? colour : colour.toLowerCase();
  let highlight = byColour.get(key);
  if (!highlight) {
    if (!sheet) {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    const name = labName
      ? `note-code-lab-${labName}`
      : `note-code-${key.slice(1)}`;
    highlight = new Highlight();
    CSS.highlights.set(name, highlight);
    sheet.insertRule(
      `::highlight(${name}) { color: ${key}; }`,
      sheet.cssRules.length,
    );
    byColour.set(key, highlight);
  }
  return highlight;
}

interface PaintedRange {
  range: Range;
  highlight: Highlight;
}

/**
 * One code block's colours, line by line. `lines` always holds every line
 * of the block as the paint is numbered (not only the painted ones), so a
 * later edit renumbers it right; `ranges[line]` is empty for a line not
 * painted.
 */
export interface BlockPaint {
  lines: string[];
  ranges: (PaintedRange[] | undefined)[];
  /** The lines that may be painted: on screen, with a margin. */
  from: number;
  to: number;
  /** One range per text node painted in, to notice it being rewritten. */
  sentinels: Map<Node, Range>;
}

export const newPaint = (): BlockPaint => ({
  lines: [],
  ranges: [],
  from: 0,
  to: 0,
  sentinels: new Map(),
});

function dropRanges(ranges: PaintedRange[]) {
  for (const { range, highlight } of ranges) highlight.delete(range);
}

/** Renumbers the paint for the block's lines now; changed lines lose it. */
export function realignPaint(paint: BlockPaint, lines: readonly string[]) {
  if (
    paint.lines.length === lines.length &&
    paint.lines.every((line, index) => line === lines[index])
  ) {
    return;
  }
  paint.ranges = realign(paint.ranges, paint.lines, lines, dropRanges);
  paint.lines = [...lines];
}

/** Takes every colour off; the paint then stands for `lines`, unpainted. */
export function clearPaint(paint: BlockPaint, lines: readonly string[] = []) {
  for (const ranges of paint.ranges) if (ranges) dropRanges(ranges);
  paint.lines = [...lines];
  paint.ranges = new Array<PaintedRange[] | undefined>(lines.length);
  paint.sentinels.clear();
}

function unpaintLine(paint: BlockPaint, line: number) {
  const ranges = paint.ranges[line];
  if (ranges) dropRanges(ranges);
  paint.ranges[line] = undefined;
}

/**
 * Painted and still in place. A range collapses when its text is
 * rewritten or its node is moved (the React node view moves its content
 * into place after a render), so such a line counts as unpainted.
 */
function linePainted(paint: BlockPaint, line: number) {
  const ranges = paint.ranges[line];
  if (!ranges) return false;
  const range = ranges[0]?.range;
  return !range || (!range.collapsed && range.startContainer.isConnected);
}

/** Finds the DOM text node and offset for an offset in the block's text. */
function textLocator(view: EditorView, contentStart: number) {
  let node: Text | null = null;
  let nodeStart = 0;
  return (offset: number, end: boolean): [Text, number] | null => {
    if (
      node?.isConnected &&
      offset >= nodeStart &&
      (end
        ? offset <= nodeStart + node.length
        : offset < nodeStart + node.length)
    ) {
      return [node, offset - nodeStart];
    }
    const found = view.domAtPos(contentStart + offset, end ? -1 : 1);
    if (found.node.nodeType !== Node.TEXT_NODE) return null;
    node = found.node as Text;
    nodeStart = offset - found.offset;
    return [node, found.offset];
  };
}

/**
 * Paints lines `from` to `to` (not included) with their tokens, those in
 * the paint's window; the others lose their colours. The paint must be
 * numbered as `lines` (`realignPaint`), and the DOM must show them.
 */
export function paintLines(
  view: EditorView,
  paint: BlockPaint,
  contentStart: number,
  lines: readonly string[],
  lineStarts: readonly number[],
  tokens: readonly (readonly HighlightedToken[] | undefined)[],
  from: number,
  to: number,
) {
  const locate = textLocator(view, contentStart);
  for (let line = from; line < to; line++) {
    unpaintLine(paint, line);
    if (line < paint.from || line >= paint.to || !tokens[line]) continue;
    const painted: PaintedRange[] = [];
    let offset = lineStarts[line] ?? 0;
    for (const token of tokens[line] ?? []) {
      const end = offset + token.content.length;
      const highlight =
        token.color && token.content.trim() ? highlightFor(token.color) : null;
      const start = highlight && locate(offset, false);
      const stop = start && locate(end, true);
      if (highlight && start && stop) {
        const range = new Range();
        range.setStart(start[0], start[1]);
        range.setEnd(stop[0], stop[1]);
        highlight.add(range);
        painted.push({ range, highlight });
        if (!paint.sentinels.has(start[0])) {
          paint.sentinels.set(start[0], range);
        }
      }
      offset = end;
    }
    paint.ranges[line] = painted;
  }
}

/**
 * Moves the window of painted lines: lines leaving it lose their colours,
 * lines in it that are not painted (or no longer in place) get theirs. The
 * paint must be numbered as `lines`.
 */
export function setPaintWindow(
  view: EditorView,
  paint: BlockPaint,
  contentStart: number,
  lines: readonly string[],
  lineStarts: readonly number[],
  tokens: readonly (readonly HighlightedToken[] | undefined)[],
  from: number,
  to: number,
) {
  for (let line = paint.from; line < paint.to; line++) {
    if (line < from || line >= to) unpaintLine(paint, line);
  }
  paint.from = from;
  paint.to = to;
  let start = -1;
  // Paint runs of unpainted lines together, so a text node is found once.
  for (let line = from; line <= to; line++) {
    const needs = line < to && tokens[line] && !linePainted(paint, line);
    if (needs && start < 0) start = line;
    if (!needs && start >= 0) {
      paintLines(
        view,
        paint,
        contentStart,
        lines,
        lineStarts,
        tokens,
        start,
        line,
      );
      start = -1;
    }
  }
}

/**
 * True when ProseMirror rewrote or replaced text the block is painted in (a
 * paste, an undo, italic or bold added nearby) or the node view moved it:
 * its ranges then sit collapsed or off the page. Looks at one range per
 * text node, so it stays cheap on every key.
 */
export function paintIsStale(paint: BlockPaint) {
  for (const range of paint.sentinels.values()) {
    if (range.collapsed || !range.startContainer.isConnected) return true;
  }
  return false;
}
