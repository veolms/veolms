/**
 * A plain block that is a terminal session: some lines are a prompt and a
 * command ("> node index.js", "$ ls", "projects/app> npm start"), the rest
 * is what the program printed. Lesson notes colour the commands as shell
 * and leave the output in the text colour.
 */
export type TerminalLine =
  { prompt: string; command: string } | { output: string };

// "$ ", "> ", "# ", "PS C:\app> ", or a path with no spaces and a ">" or "$".
const PROMPT = /^(PS [^>\n]*> |[$>#] |[\w~./:\-]+[>$] )(?=\S)/u;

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
