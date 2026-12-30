import { redact } from "./veo-agent.redact.ts";

/**
 * Checks what the AI wrote before anybody sees it. It may only say in other
 * words what the learner said: a text that adds a number, a day, a refund, a
 * promise or a link, or asks for a secret, is dropped and the fixed text is
 * used. When in doubt a text goes; nothing is lost by it.
 */

export const WRITTEN_MAX = {
  title: 80,
  summary: 240,
  question: 160,
  reply: 600,
} as const;

/** Why a text was dropped: noted in the audit, without the text. */
export type WrittenProblem =
  | "empty"
  | "long"
  | "marks"
  | "private"
  | "number"
  | "day"
  | "refund"
  | "promise"
  | "secret"
  | "language"
  | "not_a_question";

export type Written = { text: string } | { problem: WrittenProblem };

const plain = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\u00AD\u200B\u2060\uFEFF]/g, "")
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .toLowerCase();

/** A word on its own, in any script (`\b` only knows Latin letters). */
const word = (list: string, flags = "u") =>
  new RegExp(`(?<![\\p{L}\\p{M}])(?:${list})(?![\\p{L}\\p{M}])`, flags);

const LINK =
  /https?:|www\.|(?<![\p{L}\d])[a-z0-9-]+\.(?:com|in|org|net|io|co|app|dev|ai|me|ly)(?![\p{L}\d])|@/u;
const DAY = word(
  "today|tonight|tomorrow|yesterday|soon|shortly|asap|immediately|(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|june|july|august|september|october|november|december|week|month|hours?|minutes?|aaj|kal|parso|parson|jaldi|turant|आज|कल|परसों|जल्द|जल्दी|तुरंत|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार|हफ़्ते|हफ्ते|घंटे|मिनट",
  "gu",
);
const REFUND =
  /refund|reimburse|compensat|money\s?back|pais[ea]\s(?:wapa?s|vapa?s)|रिफ़?ंड|पैस[ेा]\sवापस/u;
const PROMISE =
  /(?<![\p{L}])(?:i(?:['’]ll|\swill)|(?:we|veo|support|(?:the|our)\steam)(?:['’]ll|\s(?:will|shall|can|have|has|are|is\sgoing)))(?![\p{L}])|guarantee|(?:has|have)\sbeen\s(?:fixed|resolved|solved|refunded|credited)|will\sbe\s(?:fixed|resolved|solved|refunded|credited)|kar\sd(?:enge|iya\sjayega)|ho\sja(?:y|)eg[ai]|mil\sja(?:y|)eg[ai]|कर\sदेंगे|कर\sदिया\sजाएगा|हो\sजाए?गा|हो\sजाए?गी|मिल\sजाए?गा/u;
const SECRET =
  /(?<![\p{L}])(?:otp|password|passcode|pin|cvv|upi|card|bank|account\snumber|e-?mail|phone|mobile|whatsapp|aadhaa?r)(?![\p{L}])|ओटीपी|पासवर्ड|पिन(?![\p{L}])|कार्ड|बैंक|फ़?ोन\sनंबर|मोबाइल|ईमेल/u;
const HAND_OVER =
  /(?<![\p{L}])(?:send|share|tell|give|reply\swith|provide|bhej\p{L}*|bata\p{L}*|dijiye)(?![\p{L}])|भेज|बता|दीजिए/u;
const HINDI = /\p{Script=Devanagari}/u;

const numbersIn = (text: string) => text.match(/\d+(?:[.,]\d+)*/g) ?? [];

/**
 * `words`: what the learner wrote about this one thing, redacted. A reply
 * is also written from approved answers, so `language` is what to write like.
 */
export function checkWritten(
  kind: keyof typeof WRITTEN_MAX,
  value: unknown,
  words: string,
  language = words,
): Written {
  if (typeof value !== "string") return { problem: "empty" };
  // A reply may have short paragraphs.
  const text = (
    kind === "reply"
      ? value.replace(/[^\S\n]+/g, " ").replace(/\s*\n\s*/g, "\n\n")
      : value.replace(/\s+/g, " ")
  ).trim();
  if (!text) return { problem: "empty" };
  if ([...text].length > WRITTEN_MAX[kind]) return { problem: "long" };
  // Markup, a "[PHONE]" from the redacted copy, anything unprintable.
  if (/[<>[\]{}|`*_#\\]|(?!\n)\p{Cc}/u.test(text)) return { problem: "marks" };
  const said = plain(words);
  const mine = plain(text);
  if (LINK.test(mine)) return { problem: "private" };
  if (/\[(?:EMAIL|PHONE|PAYMENT|CODE)\]/.test(redact(text))) {
    return { problem: "private" };
  }
  const known = new Set(numbersIn(said));
  if (numbersIn(mine).some((number) => !known.has(number))) {
    return { problem: "number" };
  }
  const days = new Set(said.match(DAY) ?? []);
  if ((mine.match(DAY) ?? []).some((day) => !days.has(day))) {
    return { problem: "day" };
  }
  if (REFUND.test(mine) && !REFUND.test(said)) return { problem: "refund" };
  if (PROMISE.test(mine)) return { problem: "promise" };
  if (SECRET.test(mine) && (kind === "question" || HAND_OVER.test(mine))) {
    return { problem: "secret" };
  }
  if (HINDI.test(text) !== HINDI.test(language)) return { problem: "language" };
  if (kind === "question" && !/^[^?]+\?$/.test(text)) {
    return { problem: "not_a_question" };
  }
  return { text };
}
