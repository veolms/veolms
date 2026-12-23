import {
  isAllowedNoteLink,
  type LessonNoteDoc,
  type NoteBlock,
  type NoteInline,
} from "@veolms/contracts";

export interface NoteMarkdownLinks {
  /** A link for the code block at `codeIndex` (0-based, document order), or null for none. */
  tryIt(codeIndex: number): string | null;
  /** A link that opens the lesson's quiz, or null to leave the quiz out. */
  quiz(): string | null;
}

/** Markdown and HTML characters in plain text, backslash-escaped so they show as typed. */
function escapeText(text: string): string {
  return (
    text
      .replace(/[\\`*_[\]<>&~$|]/g, "\\$&")
      // Line starts that would begin a heading, list or rule.
      .replace(/(^|\n)([#+=-])/g, "$1\\$2")
      .replace(/(^|\n)(\d+)([.)])/g, "$1$2\\$3")
  );
}

/** An address safe inside `[text](<…>)`. `own` skips the website-link check for our own links. */
function href(url: string, own = false): string | null {
  if (!own && !isAllowedNoteLink(url)) return null;
  return `<${url.replace(/[<>\s|]/g, (c) => encodeURIComponent(c))}>`;
}

/**
 * Note pictures are drawn for a light page (dark text, no background of their own).
 * The reading view can be dark, so the picture brings a light background; its own
 * `style` comes after ours and wins.
 */
function onLightSurface(svg: string): string {
  return svg.replace(
    /<svg\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/i,
    (_tag, attrs: string) => {
      const own = /(\sstyle\s*=\s*["'])/i;
      return own.test(attrs)
        ? `<svg${attrs.replace(own, "$1background:#fff;")}>`
        : `<svg${attrs.replace(/\/?$/, (end) => ` style="background:#fff"${end}`)}>`;
    },
  );
}

/** A fence longer than any backtick run inside, so the code cannot close it early. */
function fenced(code: string, language: string): string {
  const longest = Math.max(
    0,
    ...(code.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${code}\n${fence}`;
}

function codeSpan(text: string): string {
  const flat = text.replace(/\n/g, " ");
  const longest = Math.max(
    0,
    ...(flat.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longest + 1);
  const pad = /^`|`$/.test(flat) ? " " : "";
  return `${fence}${pad}${flat}${pad}${fence}`;
}

/** Markers go round the words only; spaces stay outside so the emphasis still renders. */
function wrap(text: string, marker: string): string {
  const [, lead = "", body = "", tail = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(
    text,
  )!;
  return body === "" ? text : `${lead}${marker}${body}${marker}${tail}`;
}

function inlineMarkdown(inline: NoteInline, flat: boolean): string {
  const marks = inline.marks ?? [];
  const has = (type: string) => marks.some((mark) => mark.type === type);
  const math = marks.find((mark) => mark.type === "inlineMath");
  let out: string;
  // `$` would close the math early and `<`/`>` could read as raw HTML: show those as code.
  if (math?.type === "inlineMath")
    out = /[$<>]/.test(math.latex)
      ? codeSpan(math.latex)
      : `$${math.latex.replace(/\n/g, " ")}$`;
  else if (has("code")) out = codeSpan(inline.text);
  else {
    const text = flat ? inline.text.replace(/\n/g, " ") : inline.text;
    out = escapeText(text).replace(/\n/g, "  \n");
  }
  if (has("bold")) out = wrap(out, "**");
  if (has("italic")) out = wrap(out, "*");
  if (has("strike")) out = wrap(out, "~~");
  const link = marks.find((mark) => mark.type === "link");
  const target = link?.type === "link" ? href(link.href) : null;
  return target ? `[${out}](${target})` : out;
}

/** A bare `|` ends a table cell even inside code or math; plain text escapes its own. */
const inCell = (inline: NoteInline): NoteInline => {
  const bars = (text: string) => text.replace(/\|/g, "\\|");
  return {
    ...inline,
    text: inline.marks?.some((mark) => mark.type === "code")
      ? bars(inline.text)
      : inline.text,
    marks: inline.marks?.map((mark) =>
      mark.type === "inlineMath" ? { ...mark, latex: bars(mark.latex) } : mark,
    ),
  };
};

/** `flat` turns line breaks into spaces, for places a break would end the block. */
function inlines(content: readonly NoteInline[], flat = true): string {
  return content.map((inline) => inlineMarkdown(inline, flat)).join("");
}

const prefixLines = (text: string, prefix: (line: string) => string) =>
  text.split("\n").map(prefix).join("\n");
const quoted = (text: string) =>
  prefixLines(text, (line) => (line === "" ? ">" : `> ${line}`));
const indented = (text: string, width: number) =>
  prefixLines(text, (line) => (line === "" ? line : " ".repeat(width) + line));
const plain = (text: string): NoteInline[] =>
  text ? [{ type: "text", text }] : [];

type ListBlock = Extract<
  NoteBlock,
  { type: "bulletList" | "orderedList" | "todoList" }
>;

function renderer(links: NoteMarkdownLinks) {
  // Counts as `collectCodeBlocks` in the extension does: document order, empty code left out.
  let codeIndex = 0;

  const blocksOf = (blocks: readonly NoteBlock[]): string[] =>
    blocks.flatMap(block).filter((piece) => piece.trim() !== "");

  const list = (b: ListBlock): string =>
    b.items
      .map((item, index) => {
        const marker =
          b.type === "bulletList"
            ? "- "
            : b.type === "orderedList"
              ? `${index + 1}. `
              : item.checked
                ? "- [x] "
                : "- [ ] ";
        const lines = [marker + inlines(item.content)];
        // A to-do's text starts after "- ", not after "- [ ] "; a deeper indent would make code.
        const childIndent = b.type === "todoList" ? 2 : marker.length;
        // A blank line keeps each child its own block instead of joining the item's paragraph.
        for (const child of blocksOf(item.children ?? [])) {
          lines.push("", indented(child, childIndent));
        }
        return lines.join("\n");
      })
      .join("\n");

  const table = (b: Extract<NoteBlock, { type: "table" }>): string => {
    const width = Math.max(...b.rows.map((row) => row.cells.length));
    const lines = b.rows.map((row) => {
      const cells = row.cells.map((cell) => inlines(cell.content.map(inCell)));
      while (cells.length < width) cells.push("");
      return `| ${cells.join(" | ")} |`;
    });
    // Markdown tables always have a header; the first row is it.
    lines.splice(1, 0, `| ${Array(width).fill("---").join(" | ")} |`);
    return lines.join("\n");
  };

  const codeBlock = (b: Extract<NoteBlock, { type: "code" }>): string[] => {
    if (b.code.trim() === "") return [];
    const index = codeIndex++;
    const tryIt = links.tryIt(index);
    const target = tryIt === null ? null : href(tryIt, true);
    return [
      ...(b.fileName ? [codeSpan(b.fileName)] : []),
      fenced(b.code, b.language.replace(/[^\w+#.-]/g, "")),
      inlines(b.caption),
      ...(target ? [`[Try it](${target})`] : []),
    ];
  };

  function block(b: NoteBlock): string[] {
    switch (b.type) {
      case "paragraph":
        return [inlines(b.content, false)];
      case "heading":
        return [
          `${"#".repeat(b.level)} ${inlines(b.content)}`,
          ...blocksOf(b.children ?? []),
        ];
      case "quote":
        return [
          quoted(
            [inlines(b.content, false), ...blocksOf(b.children ?? [])].join(
              "\n\n",
            ),
          ),
        ];
      case "callout": {
        const icon = typeof b.icon === "string" ? `${escapeText(b.icon)} ` : "";
        return [
          quoted(
            [icon + inlines(b.content, false), ...blocksOf(b.children)].join(
              "\n\n",
            ),
          ),
        ];
      }
      case "toggle":
        return [wrap(inlines(b.summary), "**"), ...blocksOf(b.children)];
      case "bulletList":
      case "orderedList":
      case "todoList":
        return [list(b)];
      case "code":
        return codeBlock(b);
      case "table":
        return [table(b)];
      case "image": {
        const alt = escapeText(b.alt.replace(/\n/g, " ").trim());
        const picture = b.svg
          ? `![${alt}](data:image/svg+xml;base64,${Buffer.from(onLightSurface(b.svg), "utf8").toString("base64")})`
          : `*Picture${alt ? `: ${alt}` : ""}. Open the notes on the website to see it.*`;
        return [picture, inlines(b.caption)];
      }
      case "divider":
        return ["---"];
      case "columns":
        return b.columns.flatMap((column) => blocksOf(column.children));
      case "embed": {
        const target = href(b.url);
        return [
          target
            ? `[Open the ${b.provider} video](${target})`
            : inlines(plain(b.url)),
        ];
      }
      case "bookmark": {
        const target = href(b.url);
        const title = inlines(plain(b.title || b.url));
        return [
          target ? `[${title}](${target})` : title,
          inlines(plain(b.description)),
        ];
      }
      case "math":
        // A `$$` line ends the math early, and `<` may be raw HTML: show those as code.
        return [
          /\$\$|[<>]/.test(b.latex)
            ? fenced(b.latex, "latex")
            : `$$\n${b.latex}\n$$`,
        ];
      case "idea":
        return [
          `## ${inlines(b.question)}`,
          ...blocksOf(b.children),
          ...(b.deeper ? ["**Go deeper**", ...blocksOf(b.deeper)] : []),
        ];
      case "timeline":
        return [
          b.events
            .map((e) => `- **${escapeText(e.when)}**: ${inlines(e.content)}`)
            .join("\n"),
        ];
      case "quiz": {
        const target = links.quiz();
        const link = target === null ? null : href(target, true);
        return link ? [`[Take the quiz](${link})`] : [];
      }
      case "lab":
        return ["Lab: open it from the lessons list."];
      case "toc":
        return [];
    }
  }

  return blocksOf;
}

/**
 * The whole note as Markdown for VS Code's reading view. Text is escaped so
 * it shows as typed, and no raw HTML is ever written; pictures use Markdown
 * image syntax. `noteMarkdownDigest` stays the short search text.
 */
export function noteToMarkdown(
  doc: LessonNoteDoc,
  links: NoteMarkdownLinks,
): string {
  const pieces = renderer(links)(doc.blocks);
  return pieces.length === 0 ? "" : `${pieces.join("\n\n").trim()}\n`;
}
