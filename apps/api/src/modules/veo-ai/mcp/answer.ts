import { AppError } from "../../../lib/errors.ts";

/** Characters in one answer; the rest comes with `from`. */
export const ANSWER_LENGTH = 20_000;

/** Longer rules than this are not repeated in every refusal. */
const LONGEST_RULES = 8_000;

/** The answer from character `from` on, saying how to get what is left. */
export function cutAnswer(text: string, from = 0): string {
  if (from > 0 && from >= text.length) return "[nothing more]";
  let end = from + ANSWER_LENGTH;
  if (end >= text.length) return text.slice(from);
  // Not between the two halves of an emoji.
  if (/[\uD800-\uDBFF]/u.test(text.charAt(end - 1))) end -= 1;
  return `${text.slice(from, end)}\n[cut: call again with "from": ${end}]`;
}

/**
 * What an AI app is told when a call fails: our own refusals in words, with
 * the right input when that was wrong; anything else could hold details of
 * the server or a learner.
 */
export function errorText(error: unknown, inputSchema?: unknown): string {
  if (!(error instanceof AppError) || error.statusCode >= 500)
    return "Something went wrong.";
  const issues = (error.issues ?? []).map(
    (issue) => `\n- ${issue.path}: ${issue.message}`,
  );
  const rules =
    error.code === "VALIDATION_ERROR" && inputSchema
      ? JSON.stringify(inputSchema)
      : "";
  const shape =
    rules.length > LONGEST_RULES
      ? '\nFor the whole input, call this tool with action "help" and input { "about": "<action>" }.'
      : rules && `\nThe input must fit: ${rules}`;
  return `${error.code}: ${error.message}${issues.join("")}${shape}`;
}
