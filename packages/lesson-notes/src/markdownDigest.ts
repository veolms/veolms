import type { LessonNoteDoc, NoteBlock, NoteInline } from "@veolms/contracts";
import { inlineText } from "./doc.ts";

/**
 * Text cut to `maxLength` UTF-16 units. A longer text loses its end, never
 * half of a surrogate pair, and gets `…` in its place.
 */
export function cutText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  let cut = text.slice(0, Math.max(0, maxLength - 1));
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** One inline run as Markdown: code, bold, italic, strike, then the link outside. */
function inlineMarkdown(inline: NoteInline): string {
  const types = new Set(inline.marks?.map((mark) => mark.type));
  let text = inline.text;
  if (types.has("code")) text = `\`${text}\``;
  if (types.has("bold")) text = `**${text}**`;
  if (types.has("italic")) text = `*${text}*`;
  if (types.has("strike")) text = `~~${text}~~`;
  const link = inline.marks?.find((mark) => mark.type === "link");
  if (link?.type === "link") text = `[${text}](${link.href})`;
  return text;
}

function inlinesMarkdown(content: readonly NoteInline[]): string {
  return content.map(inlineMarkdown).join("");
}

function quoted(text: string): string {
  return text
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
}

function indented(text: string): string {
  return text
    .split("\n")
    .map((line) => (line === "" ? line : `  ${line}`))
    .join("\n");
}

function blocksMarkdown(blocks: readonly NoteBlock[]): string[] {
  return blocks.flatMap(blockMarkdown).filter((piece) => piece.trim() !== "");
}

function listMarkdown(
  block: Extract<
    NoteBlock,
    { type: "bulletList" | "orderedList" | "todoList" }
  >,
): string {
  return block.items
    .map((item, index) => {
      const marker =
        block.type === "bulletList"
          ? "- "
          : block.type === "orderedList"
            ? `${index + 1}. `
            : item.checked
              ? "- [x] "
              : "- [ ] ";
      const lines = [marker + inlinesMarkdown(item.content)];
      for (const child of blocksMarkdown(item.children ?? [])) {
        lines.push(indented(child));
      }
      return lines.join("\n");
    })
    .join("\n");
}

function tableMarkdown(block: Extract<NoteBlock, { type: "table" }>): string {
  const rows = block.rows.map(
    (row) =>
      `| ${row.cells
        .map((cell) => inlineText(cell.content).replaceAll("|", "\\|"))
        .join(" | ")} |`,
  );
  const header = block.rows[0]?.cells.length ?? 0;
  rows.splice(
    1,
    0,
    `| ${Array.from({ length: header }, () => "---").join(" | ")} |`,
  );
  return rows.join("\n");
}

function blockMarkdown(block: NoteBlock): string[] {
  switch (block.type) {
    case "paragraph":
      return [inlinesMarkdown(block.content)];
    case "heading":
      return [
        `${"#".repeat(block.level)} ${inlinesMarkdown(block.content)}`,
        ...blocksMarkdown(block.children ?? []),
      ];
    case "quote":
      return [
        quoted(
          [
            inlinesMarkdown(block.content),
            ...blocksMarkdown(block.children ?? []),
          ].join("\n\n"),
        ),
      ];
    case "callout": {
      const icon = typeof block.icon === "string" ? `${block.icon} ` : "";
      return [
        quoted(
          [
            icon + inlinesMarkdown(block.content),
            ...blocksMarkdown(block.children),
          ].join("\n\n"),
        ),
      ];
    }
    case "toggle":
      return [
        inlinesMarkdown(block.summary),
        ...blocksMarkdown(block.children),
      ];
    case "bulletList":
    case "orderedList":
    case "todoList":
      return [listMarkdown(block)];
    case "code":
      return [
        `\`\`\`${block.language}\n${block.code}\n\`\`\``,
        inlinesMarkdown(block.caption),
      ];
    case "table":
      return [tableMarkdown(block)];
    case "image":
      return [
        `[${block.alt.trim() || inlineText(block.caption).trim() || "Picture"}]`,
      ];
    case "divider":
      return ["---"];
    case "columns":
      return block.columns.flatMap((column) => blocksMarkdown(column.children));
    case "embed":
      return [block.url];
    case "bookmark":
      return [block.title ? `[${block.title}](${block.url})` : block.url];
    case "math":
      return [`$$\n${block.latex}\n$$`];
    case "idea":
      return [
        `## ${inlinesMarkdown(block.question)}`,
        ...blocksMarkdown(block.children),
        ...(block.deeper
          ? ["Go deeper:", ...blocksMarkdown(block.deeper)]
          : []),
      ];
    case "timeline":
      return [
        block.events
          .map((event) => `- ${event.when}: ${inlinesMarkdown(event.content)}`)
          .join("\n"),
      ];
    case "toc":
    case "quiz":
    case "lab":
      return [];
  }
}

/**
 * The note as Markdown, cut to `maxLength`: kept beside the document so
 * search, feeds and @mentions read a note as they read any other text.
 * Nothing is escaped, so `@user_name` stays a mention.
 */
export function noteMarkdownDigest(
  doc: LessonNoteDoc,
  maxLength: number,
): string {
  return cutText(blocksMarkdown(doc.blocks).join("\n\n").trim(), maxLength);
}
