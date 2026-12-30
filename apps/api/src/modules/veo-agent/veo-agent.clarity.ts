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
      ),
      /(?:पैसे|पैसा|पेमेंट|भुगतान).{0,40}(?:कट|फेल|अटक|नहीं)/u,
      /रिफंड.{0,30}नहीं/u,
    ],
  ],
  [
    "account",
    [
      ...latin(
        String.raw`\b(?:log ?in|sign ?in|otp|password)\b.{0,30}\b${NOT}\b`,
        String.raw`\b(?:cannot|can'?t|couldn'?t|unable to|not able to)\b.{0,15}\b(?:log ?in|sign ?in)\b`,
      ),
      /(?:लॉगिन|लॉग इन|ओटीपी|otp|पासवर्ड).{0,30}(?:नहीं|गलत)/iu,
    ],
  ],
  [
    "access",
    [
      ...latin(
        String.raw`\b(?:course|lesson|lecture)s?\b.{0,30}\blocked\b`,
        String.raw`\bcourse\b.{0,30}\b${NOT}\b.{0,15}\b(?:open|unlock|access|mila|mil|khul|dikh)`,
        String.raw`\b(?:cannot|can'?t|couldn'?t|unable to|not able to|lost|no)\b.{0,15}\baccess\b`,
      ),
      /कोर्स.{0,40}(?:नहीं|लॉक)/u,
    ],
  ],
];

/** A question about how things work, not a report. */
const HOW_QUESTION =
  /^\s*(?:which|what|how|where|when|do|does|is|are|kya|kaise|kaun)\b[^\n]*\?\s*$/i;

/**
 * A payment, access or sign-in problem said in so many words. Used beside
 * Jev's own reading, and instead of it when Jev cannot be asked.
 */
export function plainReach(text: string): Reach | null {
  if (HOW_QUESTION.test(text)) return null;
  for (const [reach, patterns] of REACH) {
    if (patterns.some((pattern) => pattern.test(text))) return reach;
  }
  return null;
}
