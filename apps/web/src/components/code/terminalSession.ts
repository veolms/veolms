import type { HighlightedToken } from "./shikiTokens";

/**
 * A plain block that is a terminal session: some lines are a prompt and a
 * command ("> node index.js", "$ ls", "projects/app> npm start",
 * "user@host:~$ ls"), the rest is what the program printed. Lesson notes
 * colour the commands as shell and leave the output in the text colour.
 */
export type TerminalLine =
  { prompt: string; command: string } | { output: string };

// "$ ", "> ", "PS C:\app> ", "user@host:~/app$ " (or "#" for root), or a
// path with no spaces and a ">" or "$". A bare "# " is not a prompt: in a
// plain block it is far more often a heading or a comment.
const PROMPT =
  /^(PS [^>\n]*> |[$>] |[\w.-]+@[\w.-]+(?::[^\s$#]*)?[$#] |[\w~./:\\-]+[>$] )(?=\S)/u;

/** Grammars a session may be labelled with ("bash", "sh", "shell"). */
const SHELL_GRAMMARS: ReadonlySet<string> = new Set(["bash", "shellscript"]);

/**
 * Whether a block coloured with this grammar (none: a plain block) is
 * looked at for a terminal session. Shell code without prompts stays shell.
 */
export function maySessionBe(grammar: string | undefined) {
  return grammar === undefined || SHELL_GRAMMARS.has(grammar);
}

/** The block's lines, or null when no line starts with a prompt. */
export function terminalSession(code: string): TerminalLine[] | null {
  let commands = 0;
  const lines = code.split("\n").map((line): TerminalLine => {
    const prompt = PROMPT.exec(line)?.[1];
    if (prompt === undefined) return { output: line };
    commands += 1;
    return { prompt, command: line.slice(prompt.length) };
  });
  return commands ? lines : null;
}

/**
 * One session line as the shell grammar is given it, as long as the line:
 * the prompt and any output are blanked, so only commands are coloured and
 * every colour still lands on its own letters.
 */
export function shellLine(line: TerminalLine) {
  return "command" in line
    ? " ".repeat(line.prompt.length) + line.command
    : " ".repeat(line.output.length);
}

/**
 * The colours of a `shellLine` put back on the real line: the prompt grey,
 * the command as coloured, output in the colour of plain text.
 */
export function sessionLineTokens(
  line: TerminalLine,
  coloured: readonly HighlightedToken[],
): HighlightedToken[] {
  if ("output" in line) {
    return line.output
      ? [{ content: line.output, color: coloured[0]?.color }]
      : [];
  }
  const tokens: HighlightedToken[] = [
    { content: line.prompt, color: "var(--muted)" },
  ];
  let offset = 0;
  for (const token of coloured) {
    const start = offset;
    offset += token.content.length;
    const from = Math.max(start, line.prompt.length);
    if (offset <= from) continue;
    tokens.push({
      ...token,
      content: line.command.slice(
        from - line.prompt.length,
        offset - line.prompt.length,
      ),
    });
  }
  return tokens;
}
