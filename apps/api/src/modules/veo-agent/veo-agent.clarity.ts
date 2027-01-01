/**
 * What the agent can tell about words without any AI: that they hold no
 * words at all, and that they plainly report a payment, access or sign-in
 * problem. Both are narrow on purpose. Whether words that pass here make
 * sense is Jev's to say (veo-agent.decisions.ts): a word list would refuse
 * real reports in Hindi, in Hinglish or with spelling mistakes.
 */

/** Questions asked about one request before it is taken as written. */
export const MAX_QUESTIONS = 2;

/** Problems that always reach the team, however little is said. */
export type Reach = "payment" | "access" | "account";

const KEYBOARD_RUN =
  /^(?:asdf|sdfg|dfgh|fghj|ghjk|hjkl|qwer|wert|erty|rtyu|tyui|yuio|uiop|zxcv|xcvb|cvbn|vbnm|fdsa|lkjh|rewq|poiu)+[a-z]{0,3}$/;

const wordsIn = (text: string) =>
  text
    .normalize("NFKC")
    // What makes ❤ a red emoji, not part of any word.
    .replace(/[\uFE0E\uFE0F\u200D\u20E3]/g, " ")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

const isMash = (word: string) =>
  KEYBOARD_RUN.test(word) ||
  /^(?:asd)+f*$/.test(word) ||
  /^(\p{L})\1{3,}$/u.test(word);

/** Keyboard mashing ("asdf", "aaaaaa") or no words at all ("???"). */
export const isNoise = (text: string): boolean => wordsIn(text).every(isMash);

/** Only emoji, as a reaction: there is an emoji and no word. */
export const isOnlyEmoji = (text: string): boolean =>
  /\p{Extended_Pictographic}/u.test(text) && wordsIn(text).length === 0;

/** The lines of a request that say something, joined. */
export const meaningfulText = (parts: readonly string[]): string =>
  parts
    .map((part) => part.trim())
    .filter((part) => part && !isNoise(part))
    .join("\n");

const NOT = String.raw`(?:not|no|never|nahi|nahin|nhi|nai|cannot|can'?t|won'?t|isn'?t|doesn'?t|didn'?t|haven'?t|unable|fail\w*)`;
const latin = (...patterns: string[]) =>
  patterns.map((pattern) => new RegExp(pattern, "i"));

const REACH: ReadonlyArray<readonly [Reach, readonly RegExp[]]> = [
  [
    "payment",
    [
      ...latin(
        String.raw`\b(?:charged|debited|deducted|paid)\b.{0,30}\b(?:twice|double|two times|again|wrong(?:ly)?)\b`,
        String.raw`\b(?:paisa|paise|money|amount|payment)\b.{0,30}\b(?:kat|kata|cut|deducted|debited|failed|fail|stuck|atak)\b`,
        String.raw`\b(?:payment|paid|paisa|paise)\b.{0,60}\bcourse\b.{0,30}\b${NOT}\b`,
        String.raw`\brefund\b.{0,30}\b${NOT}\b`,
        String.raw`\b${NOT}\b.{0,20}\b(?:refund|money back)\b`,
      ),
      /(?:पैसे|पैसा|पेमेंट|भुगतान).{0,40}(?:कट|फेल|अटक|नहीं)/u,
      /रिफंड.{0,30}नहीं/u,
    ],
  ],
  [
    "account",
    [
      ...latin(
        String.raw`\b(?:log[ -]?in|sign[ -]?in|otp|password)\b.{0,30}\b${NOT}\b`,
        String.raw`\b(?:cannot|can'?t|couldn'?t|unable to|not able to)\b.{0,15}\b(?:log[ -]?in|sign[ -]?in)\b`,
        String.raw`\b(?:no|didn'?t get|did not get|haven'?t (?:got|received)|not (?:getting|receiving))\b.{0,12}\botp\b`,
      ),
      /(?:लॉगिन|लॉग इन|ओटीपी|otp|पासवर्ड).{0,30}(?:नहीं|गलत)/iu,
    ],
  ],
  [
    "access",
    [
      ...latin(
        String.raw`\b(?:course|lesson|lecture)s?\b(?:(?!\b(?:not|no longer|isn'?t|nahi)\b).){0,30}\blocked\b(?!.{0,20}\b(?:nahi|nahin|earlier|before)\b)`,
        String.raw`\bcourse\b.{0,30}\b${NOT}\b.{0,15}\b(?:open|unlock|access|mila|mil|khul|dikh)`,
        String.raw`\bcourse\b.{0,15}\b(?:open|unlock|access)\b.{0,8}\b(?:nahi|nahin|nhi|nai)\b`,
        String.raw`\b(?:cannot|can'?t|couldn'?t|unable to|not able to|lost|no)\b.{0,15}\baccess\b`,
      ),
      /कोर्स.{0,12}(?:लॉक(?!.{0,8}नहीं)|(?:नहीं|नही).{0,6}(?:खुल|मिल|दिख)|(?:ओपन|खुल|मिल|दिख).{0,6}(?:नहीं|नही))/u,
    ],
  ],
];

/** A question about how things work, not a report. */
const HOW_QUESTION =
  /^\s*(?:which|what|how|where|when|do|does|is|are|kya|kaise|kaun)\b[^\n]*\?\s*$/i;

/** Something that already happened to them, also inside a question. */
const HAPPENED =
  /\b(?:charged|debited|deducted)\b.{0,30}\b(?:twice|double|two times)\b|\bnahin?\s+(?:aaya|aayi|aa raha|mila|hua|ho raha|khul)|नहीं\s*(?:आया|आ रहा|मिला|हुआ|खुल)/iu;

/**
 * A payment, access or sign-in problem said in so many words. Used beside
 * Jev's own reading, and instead of it when Jev cannot be asked.
 */
export function plainReach(text: string): Reach | null {
  if (HOW_QUESTION.test(text) && !HAPPENED.test(text)) return null;
  for (const [reach, patterns] of REACH) {
    if (patterns.some((pattern) => pattern.test(text))) return reach;
  }
  return null;
}
