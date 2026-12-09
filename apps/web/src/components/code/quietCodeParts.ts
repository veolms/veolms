/**
 * The quiet code of lesson notes is not syntax-coloured: everything is in
 * the text colour except strings and comments, which are grey. This splits
 * a line of C-like code (JavaScript, TypeScript, JSON) into those parts. It
 * is a plain scan, not a parser: a string or a comment starts where it
 * starts in the line, and a block comment or a template string that runs
 * on to the next line stays grey there too.
 */

export interface QuietCodePart {
  text: string;
  quiet: boolean;
}

const C_LIKE = new Set([
  "javascript",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "typescript",
  "ts",
  "tsx",
  "json",
  "jsonc",
]);

/** Whether this language's strings and comments are greyed. */
export function hasQuietParts(language: string | undefined): boolean {
  return C_LIKE.has((language ?? "").toLowerCase());
}

type Open = null | "block" | "`";

/** Each line of `code`, split into plain and grey parts. */
export function quietCodeLines(code: string): QuietCodePart[][] {
  const lines: QuietCodePart[][] = [];
  let open: Open = null;
  for (const line of code.split("\n")) {
    const parts: QuietCodePart[] = [];
    const push = (text: string, quiet: boolean) => {
      if (!text) return;
      const last = parts[parts.length - 1];
      if (last && last.quiet === quiet) last.text += text;
      else parts.push({ text, quiet });
    };
    let index = 0;
    while (index < line.length) {
      if (open === "block") {
        const end = line.indexOf("*/", index);
        const stop = end === -1 ? line.length : end + 2;
        push(line.slice(index, stop), true);
        index = stop;
        if (end !== -1) open = null;
        continue;
      }
      if (open === "`") {
        const stop = closingQuote(line, index, "`");
        push(line.slice(index, stop ?? line.length), true);
        index = stop ?? line.length;
        if (stop !== null) open = null;
        continue;
      }
      const char = line[index];
      const next = line[index + 1];
      if (char === "/" && next === "/") {
        push(line.slice(index), true);
        break;
      }
      if (char === "/" && next === "*") {
        open = "block";
        push("/*", true);
        index += 2;
        continue;
      }
      if (char === '"' || char === "'" || char === "`") {
        const stop = closingQuote(line, index + 1, char);
        if (stop === null && char === "`") open = "`";
        const end = stop ?? line.length;
        push(line.slice(index, end), true);
        index = end;
        continue;
      }
      push(char ?? "", false);
      index += 1;
    }
    lines.push(parts);
  }
  return lines;
}

/** The index just after the quote that closes a string, or null. */
function closingQuote(line: string, from: number, quote: string) {
  for (let index = from; index < line.length; index += 1) {
    if (line[index] === "\\") index += 1;
    else if (line[index] === quote) return index + 1;
  }
  return null;
}
