/**
 * Takes what could identify a person out of text learners wrote, before any
 * of it is sent to an AI provider: email addresses, links, @mentions, phone
 * numbers and the names of the people in the discussion.
 *
 * Best effort: a name nobody in the discussion carries (a friend a learner
 * mentions) is not known here and stays. The summary's instructions and a
 * second pass over the AI's answer cover that case.
 */

// Both start only where a run of such characters starts: tried again from
// every letter, one long comment would hold the server up for seconds.
const EMAIL =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
/**
 * With http:// or www., or a bare domain followed by a path
 * ("github.com/name"). The path keeps code such as fs.readFile out.
 */
const LINK =
  /(?:https?:\/\/|www\.|(?<![\p{L}\p{N}.-])[\p{L}\p{N}.-]*\.(?:com|in|io|dev|me|org|net|co|app|ai|so|gg|xyz)\/)[^\s<>"']*/giu;
const MENTION = /@[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*/gu;
/**
 * An optional +, then 9 digits or more with spaces, dashes, dots or
 * brackets between: "+91 98765 43210", "(555) 123-4567", "555.123.4567".
 */
const PHONE = /\+?\(?\d(?:[ .()-]{0,3}\d){8,}/gu;

/** Part of a word in any script: a name is replaced only as a whole word. */
const WORD = "[\\p{L}\\p{N}\\p{M}_]";
const MIN_NAME_CHARS = 3;

function escapeForRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/** Scripts written without spaces, or with endings joined to a name: no word
 * edge tells where a name stops. */
const JOINED_SCRIPT =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]{2,}$/u;

/** A two-letter name part ("Li", "Om") that is not written all in small
 * letters, or is of a script that has none. */
function isShortName(token: string) {
  return (
    token.length === 2 &&
    (token !== token.toLowerCase() || /^\p{Lo}[\p{Lo}\p{M}]$/u.test(token))
  );
}

/**
 * Every name and each of its parts, longest first. Parts of two letters
 * are kept apart: they are matched only as written ("Li", never "li"), so
 * small words such as "on" and "is" are safe. One letter is never a name.
 */
function nameTokens(names: readonly string[]) {
  const tokens = new Set<string>();
  const short = new Set<string>();
  const joined = new Set<string>();
  for (const name of names) {
    const whole = name.trim().replace(/\s+/gu, " ");
    for (const token of [whole, ...whole.split(" ")]) {
      if (JOINED_SCRIPT.test(token)) joined.add(token);
      else if (token.length >= MIN_NAME_CHARS) tokens.add(token.toLowerCase());
      else if (isShortName(token)) short.add(token);
    }
  }
  const longestFirst = (some: Set<string>) =>
    [...some].sort((left, right) => right.length - left.length);
  return {
    tokens: longestFirst(tokens),
    short: [...short],
    joined: longestFirst(joined),
  };
}

function wholeWord(tokens: readonly string[], flags: string) {
  return new RegExp(
    `(?<!${WORD})(?:${tokens.map(escapeForRegex).join("|")})(?!${WORD})`,
    flags,
  );
}

export function scrubLearnerText(
  text: string,
  names: readonly string[],
): string {
  let clean = text
    .replace(EMAIL, "[email]")
    .replace(LINK, "[link]")
    .replace(MENTION, "[name]")
    .replace(PHONE, "[phone]");

  const { tokens, short, joined } = nameTokens(names);
  if (tokens.length > 0)
    clean = clean.replace(wholeWord(tokens, "giu"), "[name]");
  if (short.length > 0) clean = clean.replace(wholeWord(short, "gu"), "[name]");
  for (const name of joined) clean = clean.replaceAll(name, "[name]");
  return clean;
}
