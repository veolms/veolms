/**
 * A lab's task as the lab screen shows it: paragraphs, lists, code and inline
 * code. Pure: markdown in, HTML text out. Everything else is escaped text.
 */

import { escapeHtml as esc } from "./panel-chrome.ts";

// The same opening as plainTask: a fence opened and closed on one line is inline code.
export const FENCE = /^(\s*)(`{3,}(?=[^`]*$)|~{3,})/;
const ITEM = /^\s*(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
/** The line under a table's header, as in `|---|:-:|`. */
const RULE = /^(?=.*\|)(?=.*-)[\s|:-]+$/;
const SPAN = /(`+)(.+?)\1/g;
const PICTURE = /!\[[^\]]*\]\(|<img\b/i;
/** The indent of a code block written without a fence. */
const CODE_INDENT = /^( {4}|\t)/;

/** The words with each code span taken out, so that nothing inside one is read as a word or a comma. */
function takeCode(text: string): { kept: string; code: string[] } {
  const code: string[] = [];
  const kept = text
    .replace(SPAN, (_, _tick, inner: string) => `\0${code.push(inner) - 1}\0`)
    // `GET` `/health` is one thing: a request.
    .replace(/\0(\d+)\0 \0(\d+)\0/g, (both, a, b) => {
      if (!/^(GET|POST|PUT|PATCH|DELETE)$/.test(code[a]!)) return both;
      code[a] += ` ${code[b]}`;
      return `\0${a}\0`;
    });
  return { kept, code };
}

/** One line's text: code spans, bold words, and a picture as its own words. */
const inline = (text: string): string => {
  const { kept, code } = takeCode(text);
  return dress(kept, code);
};

function dress(kept: string, code: string[]): string {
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

/** "GET / returns A, POST /login returns B, and anything else returns C": a row for each. */
function rows(text: string): string {
  const { kept, code } = takeCode(text);
  const [, lead = "", rest = ""] = /^(?:(.*?:)\s+)?(.*)$/s.exec(kept) ?? [];
  const parts = rest
    .replace(/\.$/, "")
    .split(/,\s+(?:and\s+)?|\s+and\s+(?=anything else\b)/)
    .map((part) =>
      /^(\S.*?) (returns|gives|prints|becomes) (.*\0\d+\0.*)$/.exec(part),
    );
  if (parts.length < 3 || parts.some((p) => !p)) return "";
  const first = (words: string) => words[0]!.toUpperCase() + words.slice(1);
  // The one word all rows share stands above them once.
  const verb = parts[0]![2]!;
  const shared = parts.every((p) => p![2] === verb);
  const head = shared
    ? `<thead><tr><td></td><th scope="col">${first(verb)}</th></tr></thead>`
    : "";
  return `${lead && `<p>${dress(lead, code)}</p>`}<table class="cases">${head}<tbody>${parts.map((p) => `<tr><th scope="row">${dress(first(p![1]!), code)}</th><td>${shared ? "" : `${p![2]} `}${dress(p![3]!, code)}</td></tr>`).join("")}</tbody></table>`;
}

const COUNT: Record<string, number> = { two: 2, three: 3, four: 4, five: 5 };

/**
 * A paragraph as its author's own lines: each says one thing. A line that stops
 * in the middle of a sentence goes on with the next one. After "Fix two
 * things." the two sentences that follow are a numbered list.
 */
function paragraph(lines: string[]): string {
  const said: string[] = [];
  for (const line of lines) {
    const last = said.at(-1);
    if (last !== undefined && !/[.:!?]$/.test(last))
      said[said.length - 1] = `${last} ${line}`;
    else said.push(line);
  }
  return said
    .map((text, i) => {
      const count = /\b(\w+) (?:things|rules)\.$/.exec(said[i - 1] ?? "")?.[1];
      const { kept, code } = takeCode(text);
      const steps = kept.split(/(?<=[.!?]) (?=[A-Z\0])/);
      if (count && COUNT[count] === steps.length)
        return `<ol>${steps.map((s) => `<li>${dress(s, code)}</li>`).join("")}</ol>`;
      return rows(text) || `<p>${inline(text)}</p>`;
    })
    .join("");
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
    if (para.length) out.push(paragraph(para));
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
