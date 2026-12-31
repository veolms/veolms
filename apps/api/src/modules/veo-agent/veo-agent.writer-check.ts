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
  | "claim"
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
/** What came of something: only the learner can have said so. */
const CLAIM =
  /(?<![\p{L}])(?:is|was|are|were|been|got|has|have|(?:ha|we|i|it|they)['’](?:s|ve|re|d))\s(?:now\s|already\s|just\s|successfully\s)?(?:success\p{L}*|approved|accepted|rejected|refunded|fixed|resolved|solved|credited|completed?|confirmed|processed|verified|working\snow|done|sent|unlocked|activated)(?![\p{L}])|(?:laut|lauta|wapa?s|vapa?s)\s(?:aa|mil|kar|diy)\p{L}*|(?:hal|solve|fix|theek|thik|approve|resolve|confirm)\sho\s(?:gay|chuk)\p{L}*|(?:kar|bhej)\s(?:diy|chuk)\p{L}*|(?:लौट|वापस)\s?(?:आ|मिल|कर|दि)[\p{L}\p{M}]*|(?:हल|ठीक|स्वीकृत|मंज़?ूर|सफल|पूरा|पूरी)\sहो\s(?:ग|चुक)[\p{L}\p{M}]*|(?:कर|भेज)\s(?:दिय|दी|चुक)[\p{L}\p{M}]*/gu;
/** "We have received your report" promises nothing. */
const RECEIVED =
  /(?<![\p{L}])we(?:['’]ve|\shave)\s(?:received|got|noted)(?![\p{L}])/gu;

const SECRET_NAME =
  "(?:otp|password|passcode|pin|cvv|upi|(?:verification|log-?in|sign-?in|security|confirmation|access|one[- ]time)\\s(?:code|pin|password)|(?:card|account|bank|phone|mobile|whatsapp|contact|aadhaa?r)\\s(?:number|no|details?)|e-?mail(?:\\s(?:address|id))?|phone|whatsapp|ओटीपी|पासवर्ड|पिन|कोड|(?:कार्ड|खाता|बैंक|फ़?ोन|मोबाइल)\\s(?:नंबर|संख्या)|ईमेल)";
/** Asked for: "What is your password?", "Login code kya hai?". */
const ASKS_SECRET = new RegExp(
  [
    `(?<![\\p{L}])(?:what|which|share|send|tell|give|enter|provide|type|reply\\swith|have)(?:['’]s)?(?:\\s(?:is|was|are|us|me|the|your|a|an|with|full|registered|current)){0,4}\\s${SECRET_NAME}(?![\\p{L}\\p{M}])`,
    `(?<![\\p{L}\\p{M}])${SECRET_NAME}\\s(?:kya|kaun|kitna|bata|bhej|de\\s|do(?![\\p{L}])|dijiye|likh|क्या|कौन|बता|भेज|दें|दीजिए|दो|लिख)`,
    `(?<![\\p{L}\\p{M}])(?:kaun\\s?s[aei]|kya|कौन\\s?स[ाीे]|क्या)\\s(?:\\S+\\s)?${SECRET_NAME}(?![\\p{L}\\p{M}])`,
    // A code that arrived is one to sign in with.
    `(?<![\\p{L}\\p{M}])(?:code|कोड)(?![\\p{L}\\p{M}]).{0,30}(?:receive|get\\b|got|arrive|aaya|aya|mila|आया|मिला)`,
  ].join("|"),
  "u",
);
const HINDI = /\p{Script=Devanagari}/u;

const numbersIn = (text: string) => text.match(/\d+(?:[.,]\d+)*/g) ?? [];
/** "2 minute" and "2 minutes" are the same time. */
const daysIn = (text: string) =>
  (text.match(DAY) ?? []).map((day) => day.replace(/^(hour|minute)s$/, "$1"));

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
  const days = new Set(daysIn(said));
  if (daysIn(mine).some((day) => !days.has(day))) {
    return { problem: "day" };
  }
  if (REFUND.test(mine) && !REFUND.test(said)) return { problem: "refund" };
  if (PROMISE.test(mine.replace(RECEIVED, " "))) return { problem: "promise" };
  // A reply speaks for the team: it says nothing of the kind at all.
  const claims = mine.match(CLAIM) ?? [];
  if (claims.some((one) => kind === "reply" || !said.includes(one))) {
    return { problem: "claim" };
  }
  if (ASKS_SECRET.test(mine)) return { problem: "secret" };
  if (HINDI.test(text) !== HINDI.test(language)) return { problem: "language" };
  // One question, with nothing said before it.
  if (kind === "question" && !/^(?:[^?.!।]|\.(?=\S))+\?$/.test(text)) {
    return { problem: "not_a_question" };
  }
  return { text };
}
