import { fromMarkdown } from "mdast-util-from-markdown";

/** An inline code span longer than this is a solution, not a word. */
const MAX_INLINE_CODE = 60;

interface MarkdownNode {
  type: string;
  value?: string;
  url?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: MarkdownNode[];
}

interface Range {
  start: number;
  end: number;
  /** A whole block, or a piece inside a line of prose. */
  block: boolean;
  /** Where its block's first line starts: the quote and list marks. */
  anchor: number;
}

const FLOW_PARENTS = new Set(["root", "blockquote", "listItem"]);
const isUpload = (url: string | undefined) =>
  Boolean(url?.includes("discussion-uploads"));

/**
 * `<pre>` and `<code>` in raw HTML, each to its closing tag or the end.
 * `judged` holds, per tag, where the last one ended: one that opens inside it
 * ends there too and adds nothing. Without it a post of nothing but `<code`
 * took minutes, for every reader.
 */
function htmlCode(
  source: string,
  from: number,
  to: number,
  judged: Map<string, number>,
) {
  const found: { start: number; end: number }[] = [];
  for (const open of source.slice(from, to).matchAll(/<(pre|code)\b/gi)) {
    const start = from + open.index;
    const tag = open[1]!.toLowerCase();
    if (start < (judged.get(tag) ?? 0)) continue;
    const closing = new RegExp(`</${open[1]}\\s*>`, "i").exec(
      source.slice(start),
    );
    const end = closing
      ? start + closing.index + closing[0].length
      : source.length;
    judged.set(tag, end);
    const text = source.slice(start, end);
    if (
      tag === "pre" ||
      text.includes("\n") ||
      // The tags themselves are not counted.
      text.replace(/<[^<>]*>/g, "").length > MAX_INLINE_CODE
    ) {
      found.push({ start, end });
    }
  }
  return found;
}

/** Where the code (and any picture of it) is, by the parser the page uses. */
function codeRanges(source: string): Range[] {
  const ranges: Range[] = [];
  const judged = new Map<string, number>();

  function visit(node: MarkdownNode, parent: string, anchor: number) {
    const start = node.position?.start.offset ?? 0;
    const end = node.position?.end.offset ?? source.length;
    const block = FLOW_PARENTS.has(parent);
    const at = block ? start : anchor;
    const take = (isBlock: boolean) =>
      ranges.push({ start, end, block: isBlock, anchor: at });

    if (node.type === "code") return take(true);
    if (
      (node.type === "inlineCode" &&
        (source.slice(start, end).includes("\n") ||
          node.value!.length > MAX_INLINE_CODE)) ||
      node.type === "image" ||
      node.type === "imageReference" ||
      (node.type === "link" && isUpload(node.url))
    ) {
      return take(false);
    }
    if (node.type === "definition" && isUpload(node.url)) return take(true);
    if (node.type === "html") {
      const html = source.slice(start, end);
      // A fence with no blank line before it is read as part of the HTML.
      if (/^[ \t>]*(```|~~~)/m.test(html) || /<img\b/i.test(html)) {
        return take(block);
      }
      // In a block of HTML the page draws nothing, so the whole block goes.
      for (const found of htmlCode(source, start, end, judged)) {
        ranges.push({
          start: block ? start : found.start,
          end: block ? Math.max(found.end, end) : found.end,
          block,
          anchor: at,
        });
      }
      return;
    }
    for (const child of node.children ?? []) visit(child, node.type, at);
  }
  visit(fromMarkdown(source) as MarkdownNode, "", 0);

  const merged: Range[] = [];
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && range.start < last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/** What starts a later line inside the same quotes and lists as `anchor`. */
function continuationAt(source: string, anchor: number) {
  // Only the quote and list marks can stand before a block on its line.
  const marks = source.slice(source.lastIndexOf("\n", anchor - 1) + 1, anchor);
  return marks.replace(/[^>\t]/g, " ");
}

function replaceRanges(
  source: string,
  ranges: readonly Range[],
  replacement: (range: Range) => string,
) {
  let out = "";
  let from = 0;
  for (const range of ranges) {
    out += source.slice(from, range.start) + replacement(range);
    from = range.end;
  }
  return out + source.slice(from);
}

/**
 * The text with every block of code taken out, an empty `covered` fence in
 * its place for the page to draw a cover on.
 */
export function coverCode(content: string): {
  content: string;
  coveredParts: number;
} {
  const ranges = codeRanges(content);
  return {
    content: replaceRanges(content, ranges, (range) => {
      const next = continuationAt(content, range.anchor);
      const fence = `\`\`\`covered\n${next}\`\`\``;
      return range.block ? fence : `\n${next}${fence}\n${next}`;
    }),
    coveredParts: ranges.length,
  };
}

/** A title is one line: what would be covered is only cut out. */
export function coverTitleCode(title: string): {
  title: string;
  coveredParts: number;
} {
  const ranges = codeRanges(title);
  return {
    title: replaceRanges(title, ranges, () => "…"),
    coveredParts: ranges.length,
  };
}
