/**
 * A lab's task as the lab screen shows it: paragraphs, lists, code and inline
 * code. Pure: markdown in, HTML text out. Everything else is escaped text.
 */

import { escapeHtml as esc } from "./panel-chrome.ts";

// The same opening as plainTask: a fence opened and closed on one line is inline code.
const FENCE = /^(\s*)(`{3,}(?=[^`]*$)|~{3,})/;
const ITEM = /^\s*(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
/** The line under a table's header, as in `|---|:-:|`. */
const RULE = /^(?=.*\|)(?=.*-)[\s|:-]+$/;
const SPAN = /(`+)(.+?)\1/g;
const PICTURE = /!\[[^\]]*\]\(|<img\b/i;
/** The indent of a code block written without a fence. */
const CODE_INDENT = /^( {4}|\t)/;

/** One line's text: code spans, bold words, and a picture as its own words. */
function inline(text: string): string {
  const code: string[] = [];
  const kept = text.replace(
    SPAN,
    (_, _tick, inner: string) => `\0${code.push(inner) - 1}\0`,
  );
  return (
    esc(kept)
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      // Not after a letter or digit: 2**10 is a power.
      .replace(
        /(?<![\w*])\*\*(?=\S)(.+?)(?<=\S)\*\*(?![\w*])/g,
        "<strong>$1</strong>",
      )
      .replace(/\0(\d+)\0/g, (_, n) => `<code>${esc(code[Number(n)]!)}</code>`)
  );
}

const box = (lines: string[]) =>
  `<div class="out">${esc(lines.join("\n"))}</div>`;

export function taskHtml(statement: string): string {
  const out: string[] = [];
  let para: string[] = [];
  let items: string[] = [];
  /** Lines shown as written: a table, or an indented code block. */
  let table: string[] = [];
  /** The open list's first number; undefined for bullets. */
  let start: number | undefined;
  let code: { lines: string[]; fence: string; indent: number } | undefined;
  /** A picture, a table or a nested list: the screen does not draw it. */
  let more = false;

  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    if (items.length) {
      const list = items.map((i) => `<li>${inline(i)}</li>`).join("");
      out.push(
        start === undefined
          ? `<ul>${list}</ul>`
          : `<ol start="${start}">${list}</ol>`,
      );
    }
    if (table.length) out.push(box(table));
    para = [];
    items = [];
    table = [];
  };

  for (const line of statement.replaceAll("\0", "").split(/\r?\n/)) {
    if (code) {
      const end = line.trim();
      if (end.startsWith(code.fence) && !end.replaceAll(code.fence[0]!, "")) {
        out.push(box(code.lines));
        code = undefined;
      } else
        code.lines.push(
          line.slice(
            Math.min(code.indent, line.length - line.trimStart().length),
          ),
        );
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      code = { lines: [], fence: fence[2]!, indent: fence[1]!.length };
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    // Under an open paragraph or list an indented line only goes on with it.
    if (
      !para.length &&
      !items.length &&
      CODE_INDENT.test(line) &&
      (table.length || !ITEM.test(line))
    ) {
      table.push(line.replace(CODE_INDENT, ""));
      continue;
    }
    if (PICTURE.test(line.replace(SPAN, ""))) more = true;
    const piped = line.trimStart().startsWith("|");
    // A table without outer pipes is known by the line under its header.
    if (RULE.test(line)) {
      more = true;
      table.push(...para.splice(-1), line);
      continue;
    }
    if (piped || (table.length && line.includes("|"))) {
      if (!table.length) flush();
      table.push(line);
      continue;
    }
    if (table.length) flush();
    const heading = HEADING.exec(line);
    const item = ITEM.exec(line);
    if (heading) {
      flush();
      out.push(`<h3>${inline(heading[1]!)}</h3>`);
    } else if (item) {
      // A nested list is drawn flat: offer the whole task.
      if (/^(\s{2}|\t)/.test(line)) more = true;
      const number = item[1] === undefined ? undefined : Number(item[1]);
      if (para.length || (number === undefined) !== (start === undefined))
        flush();
      if (!items.length) start = number;
      items.push(item[2]!);
    } else if (items.length && /^\s/.test(line)) {
      items[items.length - 1] += ` ${line.trim()}`;
    } else {
      if (items.length) flush();
      para.push(line.trim());
    }
  }
  if (code) out.push(box(code.lines));
  flush();
  return `<div class="col task">${out.join("")}${more ? '<button type="button" class="link" data-type="task">Read the whole task</button>' : ""}</div>`;
}
