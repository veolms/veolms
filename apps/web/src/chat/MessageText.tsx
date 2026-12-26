import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import type { ReactNode } from "react";

import { HighlightedCodeBlock } from "../components/code/HighlightedCodeBlock";
import { cn } from "../lib/utils";

/**
 * Message text as WhatsApp shows it: links become links, the people
 * really mentioned are highlighted (any other "@word" is plain text),
 * and *bold*, _italic_, ~strike~ and `code` are formatted;
 * a ```fenced block``` shows as code with a Copy button (for a class
 * of programmers, the thing most often sent).
 *
 * Markdown pasted in (from notes, a README, an AI's answer) reads as it
 * was meant to as well: [text](link) links, **bold**, # headings and
 * | tables |. Those used to show as raw pipes, brackets and asterisks.
 * Plain text only: nothing is ever rendered as HTML.
 */

const TOKEN =
  /(\[[^\]\n]+\]\([^\s()]+\))|(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])|(@(?=[\p{L}\p{N}_]))|(`[^`\n]+`)|(\*\*(?:[^*\n]|\*(?!\*))+\*\*)|(__(?:[^_\n]|_(?!_))+__)|(\*[^*\n]+\*)|(_[^_\n]+_)|(~~[^~\n]+~~)|(~[^~\n]+~)/gu;
const MARKDOWN_LINK = /^\[([^\]\n]+)\]\(([^\s()]+)\)$/;

// A language name only counts on the fence's own line ("```js" + newline);
// "```const x = 1```" on one line is all code.
const FENCE = /```(?:([\w+#.-]+)?[ \t]*\n)?([\s\S]*?)```/g;

/** A word character: an @name must not run on into one, or follow one. */
const WORD_CHAR = /[\p{L}\p{N}_]/u;
/** What an "@" starts when it is not a mention: shown as it was typed. */
const AT_WORD = /^@[\p{L}\p{N}_.-]+/u;

function isInsideWord(text: string, start: number, end: number): boolean {
  return (
    (start > 0 && WORD_CHAR.test(text[start - 1] ?? "")) ||
    WORD_CHAR.test(text[end] ?? "")
  );
}

export interface MentionedPerson {
  id: string;
  name: string;
}

/** Who a message really mentions: only they are shown as mentions. */
export interface MessageMentions {
  people: readonly MentionedPerson[];
  /** @everyone (or @all) was a real mention, sent by staff. */
  everyone: boolean;
  /** A mentioned person was clicked: show their card. */
  onOpen?: (person: MentionedPerson, anchor: HTMLElement) => void;
}

/**
 * The mention an "@" at `index` starts: the longest name of someone
 * mentioned that follows it whole, case aside. None after a letter
 * ("name@mail.com") or for a name typed by hand.
 */
function mentionAt(
  text: string,
  index: number,
  mentions: MessageMentions | undefined,
): { label: string; person: MentionedPerson | null } | null {
  if (!mentions) return null;
  if (index > 0 && WORD_CHAR.test(text[index - 1] ?? "")) return null;
  const names: { name: string; person: MentionedPerson | null }[] = [];
  for (const person of mentions.people) {
    const name = person.name.trim();
    if (name) names.push({ name, person });
  }
  if (mentions.everyone) {
    names.push({ name: "everyone", person: null });
    names.push({ name: "all", person: null });
  }
  names.sort((a, b) => b.name.length - a.name.length);
  for (const { name, person } of names) {
    const end = index + 1 + name.length;
    if (
      text.slice(index + 1, end).toLowerCase() === name.toLowerCase() &&
      !WORD_CHAR.test(text[end] ?? "")
    ) {
      return { label: text.slice(index, end), person };
    }
  }
  return null;
}

/** The start of a long message; a code block it cuts through is closed again. */
export function closeCutCode(cut: string, whole: string): string {
  const inCode = [...whole.matchAll(FENCE)].some(
    ({ 0: block, index }) =>
      index + 3 <= cut.length && index + block.length > cut.length,
  );
  return inCode ? `${cut}\n\`\`\`` : cut;
}

export function MessageText({
  text,
  mentions,
}: {
  text: string;
  /** Who it really mentions; without it, no "@word" is a mention. */
  mentions?: MessageMentions;
}) {
  const blocks: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(FENCE)) {
    const index = match.index ?? 0;
    // The line breaks around a block belong to the block, not the text.
    const before = text.slice(at, index).replace(/\n$/, "");
    if (before)
      blocks.push(<Lines key={`t${at}`} text={before} mentions={mentions} />);
    blocks.push(
      <HighlightedCodeBlock
        key={`c${index}`}
        className="my-1.5 text-left"
        language={(match[1] ?? "").trim()}
        code={(match[2] ?? "").replace(/\n$/, "")}
      />,
    );
    at = index + match[0].length;
    if (text[at] === "\n") at += 1;
  }
  if (at < text.length)
    blocks.push(
      <Lines key={`t${at}`} text={text.slice(at)} mentions={mentions} />,
    );
  // Only the mentioned names stand out (bold, accent colour), as in
  // WhatsApp: the rest of a message that mentions you is not tinted.
  return <>{blocks}</>;
}

const LIST_LINE = /^(\s*)([-*]|\d{1,3}\.) +(.*)$/;
/** A Markdown task item's box after the marker: "- [ ] to do", "- [x] done". */
const TASK_BOX = /^\[([ xX])\] +(.*)$/;
const QUOTE_LINE = /^> ?(.*)$/;
const HEADING_LINE = /^(#{1,6}) +(.*)$/;
const HR_LINE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
/** A row of a Markdown table: "| a | b |" (the outer pipes may be left off). */
const TABLE_ROW = /^\s*\|.*\|\s*$|^[^|\n]*\|[^|\n]*\|/;
/** The line under a table's header: "|---|:--:|". */
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

function tableCells(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split("|").map((cell) => cell.trim());
}

/** Whether a table starts at `index`: its header, then its rule line. */
function startsTable(lines: string[], index: number): boolean {
  return (
    TABLE_ROW.test(lines[index] ?? "") &&
    TABLE_RULE.test(lines[index + 1] ?? "")
  );
}

/**
 * WhatsApp and Markdown block formats, line by line: "- " / "* " / nested
 * bullets, "1. " numbered items, "> " quotes, "# " headings, "---" dividers,
 * and "| a | b |" tables; other lines stay plain text.
 */
const NEWLINE = "\n";

function Lines({
  text,
  mentions,
}: {
  text: string;
  mentions?: MessageMentions;
}) {
  const lines = text.split(NEWLINE);
  if (
    !lines.some(
      (line, index) =>
        LIST_LINE.test(line) ||
        QUOTE_LINE.test(line) ||
        HEADING_LINE.test(line) ||
        HR_LINE.test(line) ||
        startsTable(lines, index),
    )
  ) {
    return <Inline text={text} mentions={mentions} />;
  }
  const out: ReactNode[] = [];
  let plain: string[] = [];
  let quote: string[] = [];
  const flushPlain = (trimEdges = false) => {
    if (plain.length === 0) return;
    let slice = plain;
    if (trimEdges) {
      while (slice.length > 0 && slice[0] === "") slice = slice.slice(1);
      while (slice.length > 0 && slice[slice.length - 1] === "") {
        slice = slice.slice(0, -1);
      }
    }
    plain = [];
    if (slice.length === 0) return;
    out.push(
      <Inline
        key={out.length}
        text={slice.join(NEWLINE)}
        mentions={mentions}
      />,
    );
  };
  const flushQuote = () => {
    if (quote.length === 0) return;
    out.push(
      <span
        key={out.length}
        className="my-0.5 block border-0 border-l-[3px] border-solid border-(--chat-line-strong) pl-2 text-(--text-secondary)"
      >
        <Inline text={quote.join(NEWLINE)} mentions={mentions} />
      </span>,
    );
    quote = [];
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (startsTable(lines, index)) {
      flushQuote();
      flushPlain(true);
      const header = tableCells(line);
      const rows: string[][] = [];
      let next = index + 2;
      while (next < lines.length && TABLE_ROW.test(lines[next] ?? "")) {
        rows.push(tableCells(lines[next] ?? ""));
        next += 1;
      }
      index = next - 1;
      out.push(
        <MessageTable
          key={out.length}
          header={header}
          rows={rows}
          mentions={mentions}
        />,
      );
      continue;
    }
    if (HR_LINE.test(line)) {
      flushQuote();
      flushPlain(true);
      out.push(
        <hr
          key={out.length}
          className="my-2 border-0 border-t border-solid border-(--chat-line-strong)"
        />,
      );
      continue;
    }
    const heading = HEADING_LINE.exec(line);
    if (heading) {
      flushQuote();
      flushPlain(true);
      out.push(
        <span
          key={out.length}
          className={cn(
            "mt-1.5 mb-0.5 block",
            heading[1] === "#" ? "text-[1.08em] font-bold" : "font-semibold",
          )}
        >
          <Inline text={heading[2] ?? ""} mentions={mentions} />
        </span>,
      );
      continue;
    }
    const listed = LIST_LINE.exec(line);
    const quoted = listed ? null : QUOTE_LINE.exec(line);
    if (quoted) {
      flushPlain(true);
      quote.push(quoted[1] ?? "");
      continue;
    }
    flushQuote();
    if (listed) {
      flushPlain(true);
      const indent = (listed[1] ?? "").replace(/\t/g, "  ").length;
      const level = Math.min(Math.floor(indent / 2), 4);
      const marker = listed[2] ?? "";
      const bullet = marker === "-" || marker === "*";
      const task = TASK_BOX.exec(listed[3] ?? "");
      if (task) {
        const done = task[1] !== " ";
        out.push(
          <span
            key={out.length}
            className={cn(
              "relative block",
              done &&
                "text-(--muted) line-through decoration-(--chat-line-strong)",
            )}
            style={{ paddingLeft: `${22 + level * 14}px` }}
          >
            {done ? (
              <CheckCircle
                size={16}
                weight="fill"
                className="absolute top-[0.2em] text-(--success)"
                style={{ left: `${level * 14}px` }}
                aria-label="Done"
              />
            ) : (
              <Circle
                size={16}
                className="absolute top-[0.2em] text-(--muted)"
                style={{ left: `${level * 14}px` }}
                aria-label="To do"
              />
            )}
            <Inline text={task[2] ?? ""} mentions={mentions} />
          </span>,
        );
        continue;
      }
      out.push(
        <span
          key={out.length}
          className="relative block"
          style={{ paddingLeft: `${20 + level * 14}px` }}
        >
          <span
            aria-hidden={bullet ? "true" : undefined}
            className="absolute w-4 text-right tabular-nums"
            style={{ left: `${level * 14}px` }}
          >
            {bullet ? (level > 0 ? "◦" : "•") : marker}
          </span>
          <Inline text={listed[3] ?? ""} mentions={mentions} />
        </span>,
      );
      continue;
    }
    plain.push(line);
  }
  flushQuote();
  flushPlain(out.length > 0);
  return <>{out}</>;
}

/**
 * A Markdown table in a message, a line under each row, scrolled sideways
 * inside the bubble when it is wider than the bubble.
 */
function MessageTable({
  header,
  rows,
  mentions,
}: {
  header: string[];
  rows: string[][];
  mentions?: MessageMentions;
}) {
  return (
    <span className="my-1.5 block max-w-full overflow-x-auto whitespace-normal [scrollbar-width:thin]">
      <table className="w-max min-w-full border-collapse text-left text-[0.92em] leading-snug">
        <thead>
          <tr>
            {header.map((cell, column) => (
              <th
                key={column}
                className="border-0 border-b border-solid border-(--chat-line-strong) px-2 py-1 font-semibold"
              >
                <Inline text={cell} mentions={mentions} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {header.map((_, column) => (
                <td
                  key={column}
                  className="border-0 border-b border-solid border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-2 py-1 align-top"
                >
                  <Inline text={row[column] ?? ""} mentions={mentions} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </span>
  );
}

function Inline({
  text,
  mentions,
}: {
  text: string;
  mentions?: MessageMentions;
}) {
  const parts: ReactNode[] = [];
  let last = 0;
  let key = 0;
  const token = new RegExp(TOKEN.source, TOKEN.flags);
  for (let match = token.exec(text); match !== null; match = token.exec(text)) {
    const index = match.index;
    if (index > last) parts.push(text.slice(last, index));
    const [
      whole,
      markdownLink,
      url,
      mention,
      code,
      strong,
      dunder,
      bold,
      italic,
      doubleStrike,
      strike,
    ] = match;
    const linked = markdownLink ? MARKDOWN_LINK.exec(markdownLink) : null;
    if (linked) {
      const [, label = "", href = ""] = linked;
      // Only a web address opens; a path on someone's computer (a file in
      // their project) is shown as its words.
      parts.push(
        /^https?:\/\//.test(href) ? (
          <a
            key={key++}
            href={href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            title={href}
            className="text-(--accent-ink) underline underline-offset-2"
          >
            {label}
          </a>
        ) : (
          <span key={key++} title={href} className="font-medium">
            {label}
          </span>
        ),
      );
    } else if (url) {
      parts.push(
        <a
          key={key++}
          href={url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="break-all text-(--accent-ink) underline underline-offset-2"
        >
          {url}
        </a>,
      );
    } else if (mention) {
      const found = mentionAt(text, index, mentions);
      const open = mentions?.onOpen;
      const person = found?.person;
      if (!found) {
        // Not someone mentioned: the "@word" is plain text.
        const typed = AT_WORD.exec(text.slice(index))?.[0] ?? mention;
        parts.push(typed);
        last = index + typed.length;
        token.lastIndex = last;
        continue;
      }
      parts.push(
        open && person ? (
          <button
            key={key++}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              open(person, event.currentTarget);
            }}
            className="inline cursor-pointer border-0 bg-transparent p-0 font-semibold text-(--chat-mention,var(--accent-ink)) hover:underline"
          >
            {found.label}
          </button>
        ) : (
          <span
            key={key++}
            className="font-semibold text-(--chat-mention,var(--accent-ink))"
          >
            {found.label}
          </span>
        ),
      );
      last = index + found.label.length;
      token.lastIndex = last;
      continue;
    } else if (code) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-[color-mix(in_srgb,var(--text)_10%,transparent)] px-1 font-mono text-[0.88em]"
        >
          {code.slice(1, -1)}
        </code>,
      );
    } else if (strong) {
      parts.push(
        <strong key={key++}>
          <Inline text={strong.slice(2, -2)} mentions={mentions} />
        </strong>,
      );
    } else if (dunder) {
      if (isInsideWord(text, index, index + whole.length)) {
        parts.push("_");
        last = index + 1;
        token.lastIndex = last;
        continue;
      }
      parts.push(
        <strong key={key++}>
          <Inline text={dunder.slice(2, -2)} mentions={mentions} />
        </strong>,
      );
    } else if (bold) {
      parts.push(
        <strong key={key++}>
          <Inline text={bold.slice(1, -1)} mentions={mentions} />
        </strong>,
      );
    } else if (italic) {
      // Preserve snake_case_identifiers (`CLAUDE_CODE_OAUTH_TOKEN`) without lookbehinds.
      if (isInsideWord(text, index, index + whole.length)) {
        parts.push("_");
        last = index + 1;
        token.lastIndex = last;
        continue;
      }
      parts.push(
        <em key={key++}>
          <Inline text={italic.slice(1, -1)} mentions={mentions} />
        </em>,
      );
    } else if (doubleStrike) {
      parts.push(
        <s key={key++}>
          <Inline text={doubleStrike.slice(2, -2)} mentions={mentions} />
        </s>,
      );
    } else if (strike) {
      parts.push(
        <s key={key++}>
          <Inline text={strike.slice(1, -1)} mentions={mentions} />
        </s>,
      );
    } else {
      parts.push(whole);
    }
    last = index + whole.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}
