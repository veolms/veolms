/**
 * What the agent reads from a message without any AI: the items in it, a
 * title, a due day. Jev answers closed questions only (it
 * writes no text), so wording the title is plain code, and the person can
 * edit it on the card before anything is made.
 */

const BULLET = /^\s*(?:[-*•]|\d{1,2}[.)])\s+(.*\S)\s*$/;

export interface MessageItems {
  /** Lines before the first bullet ("Tasks for Rahul:"). Shared by all items. */
  preamble: string;
  items: string[];
  /** There were more items than the agent takes in one message. */
  truncated: boolean;
}

/** A list of two or more bullet or numbered lines is several items. */
export function splitItems(text: string, max: number): MessageItems {
  const lines = text.split(/\r?\n/);
  const firstBullet = lines.findIndex((line) => BULLET.test(line));
  const bullets = lines
    .map((line) => BULLET.exec(line)?.[1] ?? null)
    .filter((line): line is string => line !== null);
  if (firstBullet === -1 || bullets.length < 2) {
    return { preamble: "", items: [text.trim()], truncated: false };
  }
  return {
    preamble: lines.slice(0, firstBullet).join("\n").trim(),
    items: bullets.slice(0, max),
    truncated: bullets.length > max,
  };
}

const LEADING: RegExp[] = [
  /^(?:hey|hi|hello|hii|namaste)\b[\s,!.:-]*/i,
  /^(?:please|pls|plz|kindly)\b[\s,:-]*/i,
  /^(?:can|could|would|will)\s+you\s+(?:please\s+)?/i,
  /^(?:i\s+(?:want|need)\s+(?:you\s+)?to|i'd\s+like\s+to|let's|lets)\s+/i,
  /^(?:create|make|add|raise|open|log|file|new|set\s*up)\s+(?:(?:this|that|it)\s+(?:as\s+)?)?(?:a|an|the|one)?\s*(?:new\s+)?(?:support\s+)?(?:task|ticket|todo|to-do|issue|request|reminder)\b[\s,:-]*(?:for|to|about|regarding|on|that)?\s*/i,
];

/** An order that stands by itself: "Task for Ann: ...", "Tell Rahul ...". */
export function isCommand(text: string): boolean {
  const cleaned = text.trim().replace(LEADING[0]!, "").replace(LEADING[1]!, "");
  return (
    /^tasks?\b/i.test(cleaned) ||
    LEADING.at(-1)!.test(cleaned) ||
    messageRequest(cleaned) !== null
  );
}

/** The message without its "please create a task for …" opening. */
export function withoutCommand(text: string): string {
  let result = text.trim();
  for (let round = 0; round < 3; round += 1) {
    const before = result;
    for (const pattern of LEADING) result = result.replace(pattern, "");
    if (result === before) break;
  }
  return result.trim();
}

/** A report without the "I have a problem:" the quick buttons start it with. */
export function withoutIntro(text: string): string {
  const rest = text
    .trim()
    .replace(
      /^i have (?:a|an) (?:feature )?(?:problem|issue|idea|suggestion)\s*[:,-]\s*/i,
      "",
    );
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : text.trim();
}

const SEND_COMMAND =
  /^(?:tell|message|msg|inform|notify|ping|text|dm|reply\s+to|write\s+to|send\s+(?:a\s+)?(?:message|msg)\s+to|let(?=(?:\s+\S+){1,3}?\s+know\b)|send(?=(?:\s+\S+){1,3}?\s+(?:a\s+)?(?:message|msg)\b))\s+(?:(?:the\s+)?(?:learner|student)\s+)?([\s\S]*)$/i;
const NAME_END =
  /^([^\n:,]*?)(?:\s*:\s*|\s*,\s+|\s*\n\s*|\s+-\s+|\s+(?:know(?:\s+that)?|that|saying(?:\s+that)?)\s+)([\s\S]*)$/i;

/**
 * "Tell Rahul Sharma that his video is fixed" as who and what. Null when the
 * words are not an order to send something.
 */
export function messageRequest(
  text: string,
): { to: string; body: string } | null {
  const cleaned = text
    .trim()
    .replace(
      /^(?:(?:hey|hi|hello|please|pls|plz|kindly)\b[\s,!.:-]*)*(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?/i,
      "",
    );
  const rest = SEND_COMMAND.exec(cleaned)?.[1]?.trim();
  if (rest === undefined) return null;
  const split = NAME_END.exec(rest);
  let to = split?.[1] ?? "";
  let body = split?.[2] ?? "";
  if (!split) {
    // No separator: a name is the first word and the capitalised ones after.
    const words = rest.split(/\s+/);
    let end = 1;
    if (words.length <= 2) end = words.length;
    else while (end < 3 && /^\p{Lu}/u.test(words[end] ?? "")) end += 1;
    to = words.slice(0, end).join(" ");
    body = words.slice(end).join(" ");
  }
  to = to.replace(/\s+(?:a\s+)?(?:message|msg)$/i, "").replace(/[.!?]+$/, "");
  // The learner reads it: "his video is fixed" is "your video is fixed".
  body = body.trim().replace(/^(?:his|her|their)\s+/i, "your ");
  return { to: to.trim(), body: body.charAt(0).toUpperCase() + body.slice(1) };
}

/** Cuts a span out of the text, with the "for"/"to" that led to it. */
export function withoutSpan(text: string, span: string): string {
  const escaped = span.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text
    .replace(
      new RegExp(
        `\\b(?:for|to|assign(?:ed)?(?:\\s+(?:this|it))?\\s+to|give(?:\\s+(?:this|it))?\\s+to|ask|tell)\\s+@?${escaped}\\b[\\s,:-]*`,
        "i",
      ),
      "",
    )
    .replace(new RegExp(`@?\\b${escaped}\\b[\\s,:-]*`, "i"), "")
    .replace(/^(?:to|that|and|should)\s+/i, "")
    .trim();
}

/**
 * A short title from the text: its first sentence, cut at a word. A one-word
 * opening ("Veo.", "Help!") is passed over when more follows.
 */
export function makeTitle(text: string, max = 90): string {
  const first =
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? "";
  const sentences = first.split(/(?<=[.!?])\s+/);
  const sentence =
    sentences.find((one) => /\S\s+\S/.test(one)) ?? sentences[0] ?? first;
  const cleaned = sentence
    .replace(/^[-*•\d.)\s]+/, "")
    .replace(/\s+/g, " ")
    .replace(/[\s,;:]+$/, "")
    .trim();
  if (!cleaned) return "";
  const cut =
    cleaned.length <= max
      ? cleaned
      : `${cleaned.slice(0, max).replace(/\s+\S*$/, "")}…`;
  return cut.charAt(0).toUpperCase() + cut.slice(1);
}

const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const ymd = (date: Date) => date.toISOString().slice(0, 10);
const dayOf = (today: string) => new Date(`${today}T00:00:00Z`);
const plusDays = (today: string, days: number) => {
  const date = dayOf(today);
  date.setUTCDate(date.getUTCDate() + days);
  return ymd(date);
};

function realDay(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? ymd(date)
    : null;
}

/**
 * A due day the message names ("tomorrow", "by Friday", "in 3 days",
 * "20 Dec", "2026-12-24", "24/12"), as `yyyy-mm-dd`, relative to `today`
 * (India's date). A day already past this year means next year's. Null when
 * the message names none.
 */
export function findDueDate(text: string, today: string): string | null {
  const lower = text.toLowerCase();
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(lower);
  if (iso) return realDay(+iso[1]!, +iso[2]!, +iso[3]!);
  if (/\bday after tomorrow\b/.test(lower)) return plusDays(today, 2);
  if (/\b(?:tomorrow|tmrw|tmr)\b/.test(lower)) return plusDays(today, 1);
  if (/\b(?:today|tonight|asap|right now)\b/.test(lower)) return today;
  const inDays = /\bin\s+(\d{1,2})\s+days?\b/.exec(lower);
  if (inDays) return plusDays(today, +inDays[1]!);
  if (/\bnext week\b/.test(lower)) return plusDays(today, 7);
  const weekday = new RegExp(
    `\\b(?:(next|this)\\s+)?(${WEEKDAYS.join("|")})\\b`,
  ).exec(lower);
  if (weekday) {
    const target = WEEKDAYS.indexOf(weekday[2]!);
    const now = dayOf(today).getUTCDay();
    let ahead = (target - now + 7) % 7;
    if (ahead === 0 && weekday[1] !== "this") ahead = 7;
    return plusDays(today, ahead);
  }
  const monthName = MONTHS.map((name) => name.slice(0, 3)).join("|");
  const dayMonth = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthName})[a-z]*\\b`,
  ).exec(lower);
  const monthDay = new RegExp(
    `\\b(${monthName})[a-z]*\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`,
  ).exec(lower);
  const named = dayMonth
    ? { day: +dayMonth[1]!, month: dayMonth[2]! }
    : monthDay
      ? { day: +monthDay[2]!, month: monthDay[1]! }
      : null;
  const slash = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(lower);
  let month: number | null = null;
  let day: number | null = null;
  let year: number | null = null;
  if (named) {
    month = MONTHS.findIndex((name) => name.startsWith(named.month)) + 1;
    day = named.day;
  } else if (slash) {
    // Day first, as in India.
    day = +slash[1]!;
    month = +slash[2]!;
    if (slash[3]) year = +slash[3]! < 100 ? 2000 + +slash[3]! : +slash[3]!;
  }
  if (month && day) {
    const thisYear = +today.slice(0, 4);
    const found = realDay(year ?? thisYear, month, day);
    if (!found) return null;
    return !year && found < today ? realDay(thisYear + 1, month, day) : found;
  }
  return null;
}
