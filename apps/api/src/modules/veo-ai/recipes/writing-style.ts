/**
 * One plain writing style for every text a person reads in an AI draft
 * (owner, 2026-12-15). It changes the wording, never the JSON shape, and goes
 * at the END of a recipe's instructions so their opening stays the same.
 */
export const WRITING_STYLE_VERSION = "style-2026-12-22";

export const WRITING_STYLE = `How to write every text a person will read (titles, questions, options, explanations, hints, summaries):
- Answer first: put the point in the first sentence.
- Short sentences, one idea in each.
- Use plain words. Explain a technical term in a few words the first time you use it.
- Write steps as a numbered list.
- No filler, no hype, and no talk about being an AI.`;

export function withWritingStyle(system: string): string {
  return `${system}\n\n${WRITING_STYLE}`;
}
