/**
 * Takes personal details out of words before an AI reads them: e-mails,
 * phone numbers, payment numbers and sign-in codes. Only the copy the AI
 * gets changes; the chat and the ticket keep the person's own words. When in
 * doubt a number goes: a category never depends on it.
 */

const EMAIL = /[^\s@<>()[\],;:]+@[^\s@<>()[\],;:]+\.[\p{L}]{2,}/gu;
const UPI = /[\w.-]{2,}@[a-z][a-z0-9]+/gi;
/** The part of a link that may hold a key: sign-in and reset links do. */
const LINK_TAIL = /(https?:\/\/[^\s?#]+)[?#]\S*/gi;
const PASSWORD =
  /((?:password|passcode|पासवर्ड)\s*(?:[:=]\s*|(?:is|hai|है)\s+(?=\S*\d)))\S+/giu;

/** Eight digits or more, however they are spaced. */
const LONG_NUMBER = /[+(]{0,2}\d(?:[\s().-]{0,3}\d){7,}/g;
const DATE = /^(?:\d{4}([-.])\d{1,2}\1\d{1,2}|\d{1,2}([-.])\d{1,2}\2\d{4})$/;

/** What gateways call things, and other long mixes of letters and digits. */
const GATEWAY_ID = /\b(?:pay|order|rfnd|inv|txn|cus|sub|pi|ch)_[a-z0-9]{6,}/gi;
const MIXED_ID =
  /(?<![\w/.-])(?=[a-z0-9]*[a-z])(?=(?:[a-z]*\d){5})[a-z0-9]{10,}\b/gi;
const PAYMENT_REF =
  /(\b(?:(?:utr|rrn|txn|upi ref)(?:\s*(?:id|no|number|ref))?|(?:order|payment|transaction|invoice|refund|reference|ref)\s*(?:id|no|number|#)|(?:card|account|a\/c)(?:\s*(?:no|number|ending(?: in| with)?)))\.?\s*(?:is|hai)?\s*[:#=-]?\s*#?)(?=[a-z0-9-]*\d)[a-z0-9-]{4,}/gi;

const CODE_WORD =
  "(?:otp|one[- ]time (?:code|password)|(?<!(?:error|status) )code|passcode|pin|cvv|ओटीपी|कोड|पिन)";
const SHORT_NUMBER = "\\d(?:[\\s-]?\\d){2,7}(?!\\d)";
const CODE_AFTER = new RegExp(
  `((?<!\\p{L})${CODE_WORD}(?!\\p{L})[^\\d]{0,25}?)${SHORT_NUMBER}`,
  "giu",
);
const CODE_BEFORE = new RegExp(
  `(?<![\\d₹])\\d(?:[\\s-]?\\d){3,7}(?!\\d)(?=[^\\d\\n]{1,20}(?<!\\p{L})${CODE_WORD}(?!\\p{L}))`,
  "giu",
);
/** A line that is only a number: the answer to "what is the code?". */
const CODE_ALONE =
  /^((?:[ \t]*(?:it['’]?s|it is|this is|this|yes|ok|okay|sir|here|the|my|code|number|is|ye|yeh|haan|ji|यह|ये|हाँ|जी)[ \t,:-]*){0,4})\d(?:[ -]?\d){3,7}(?=[ \t]*(?:hai|है|sir|please|ji|जी)?[ \t.!]*$)/gimu;

export function redact(text: string): string {
  return (
    text
      .normalize("NFKC")
      // Invisible characters that would split a number.
      .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, (mark) =>
        // Hindi and emoji are written with joiners.
        mark === "\u200C" || mark === "\u200D" ? mark : "",
      )
      .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966))
      .replace(/(?<=\d)[\u200C\u200D]+(?=\d)/g, "")
      .replace(EMAIL, "[EMAIL]")
      .replace(UPI, "[PAYMENT]")
      .replace(LINK_TAIL, "$1")
      .replace(PASSWORD, "$1[CODE]")
      .replace(GATEWAY_ID, "[PAYMENT]")
      .replace(LONG_NUMBER, (found, at: number, whole: string) => {
        if (DATE.test(found)) return found;
        const digits = found.replace(/\D/g, "").length;
        const phone =
          (found.startsWith("+") || (digits >= 10 && digits <= 12)) &&
          !/(?:utr|rrn|txn|ref|account|card)\W{0,3}(?:(?:no|number|id)\W{0,3})?(?:is\W)?$/i.test(
            whole.slice(Math.max(0, at - 30), at),
          );
        return phone ? "[PHONE]" : "[PAYMENT]";
      })
      .replace(PAYMENT_REF, "$1[PAYMENT]")
      .replace(MIXED_ID, "[PAYMENT]")
      .replace(CODE_AFTER, "$1[CODE]")
      .replace(CODE_BEFORE, "[CODE]")
      .replace(CODE_ALONE, "$1[CODE]")
  );
}
