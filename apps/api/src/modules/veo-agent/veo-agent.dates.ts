/**
 * The day a message says something is due. Used only when the words clearly
 * say one: "24/7", "5 marks" and "broken since Monday" name no due day, and
 * a day that can be read two ways is asked about.
 */

export type DueDay =
  | { kind: "none" }
  /** `check`: "by 24 Dec" on 31 December gives a day almost a year away. */
  | { kind: "on"; day: string; check?: true }
  /** A due day is meant, but not which: the days it can be, if any. */
  | { kind: "unclear"; days: string[] };

const WEEKDAYS =
  "sunday|monday|tuesday|wednesday|thursday|friday|saturday".split("|");
const MONTHS =
  "january|february|march|april|may|june|july|august|september|october|november|december".split(
    "|",
  );
const MONTH = `(?:${MONTHS.join("|")}|sept|${MONTHS.map((name) => name.slice(0, 3)).join("|")})`;

/** Right before a day: it is a deadline. */
const DEADLINE =
  /\b(?:by|before|due(?:\s+date)?(?:\s+(?:is|on|by))?|until|till|deadline(?:\s+is)?|latest)\s*:?\s*(?:the\s+)?$/i;
/** Right after a day: "Friday tak", "Monday se pehle". */
const DEADLINE_AFTER = /^\s*(?:tak|(?:se\s+)?pehle)\b/i;
/** "kal tak chal raha tha": until when it still worked. */
const WAS_FINE = /\b(?:tha|thi)\b/i;
/** Between two days that are both meant: "by Monday or Tuesday". */
const OR = /^\s*(?:,|or|and|ya|aur|\/)\s*(?:(?:by|before|on)\s+)?(?:the\s+)?$/i;
/** Right before a day: a day is meant, maybe not a deadline. */
const DAY_FOLLOWS = /\b(?:on|for|date(?:\s+is)?)\s*:?\s*(?:the\s+)?$/i;
/** Right before a day: when something began, or how often it happens. */
const NOT_DUE =
  /\b(?:since|from|last|past|every|each|after|was|were|between(?:\s+\S+\s+and)?)\s+(?:the\s+)?$/i;

const ymd = (date: Date) => date.toISOString().slice(0, 10);
const dayOf = (day: string) => new Date(`${day}T00:00:00Z`);
const plusDays = (day: string, days: number) => {
  const date = dayOf(day);
  date.setUTCDate(date.getUTCDate() + days);
  return ymd(date);
};

function realDay(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? ymd(date)
    : null;
}

/** Longer than this from now, without a year: an old day, most likely. */
const FAR_DAYS = 300;

interface Found {
  at: number;
  end: number;
  /** The days it can be; none when there is no such day. */
  days: string[];
  /** Only a day when the words before it say so ("on 5/1"). */
  needs?: "deadline" | "context";
}

/** A day and month without a year: the next one there is. */
function comingDay(today: string, month: number, day: number): string | null {
  const year = +today.slice(0, 4);
  const found = realDay(year, month, day);
  return found && found < today ? realDay(year + 1, month, day) : found;
}

function daysIn(text: string, today: string): Found[] {
  const found: Found[] = [];
  const each = (
    pattern: string,
    read: (match: RegExpExecArray) => Omit<Found, "at" | "end"> | null,
  ) => {
    for (const match of text.matchAll(new RegExp(pattern, "gi"))) {
      const at = match.index;
      const end = at + match[0].length;
      // The first pattern to read these words has them.
      if (found.some((one) => at < one.end && end > one.at)) continue;
      const one = read(match);
      if (one) found.push({ at, end, ...one });
    }
  };
  const days = (...list: Array<string | null>) => ({
    days: list.filter((one) => one !== null),
  });

  each(String.raw`\b(\d{4})-(\d{2})-(\d{2})\b`, (m) =>
    days(realDay(+m[1]!, +m[2]!, +m[3]!)),
  );
  each(String.raw`\bday after tomorrow\b|\bparso(?:n)?\s+tak\b`, () =>
    days(plusDays(today, 2)),
  );
  each(String.raw`\b(?:tomorrow|tmrw|tmr)\b|\bkal\s+tak\b`, () =>
    days(plusDays(today, 1)),
  );
  each(String.raw`\b(?:today|tonight)\b|\baaj\s+tak\b`, () => days(today));
  each(String.raw`\b(?:in|within)\s+(\d{1,2})\s+days?\b`, (m) =>
    days(plusDays(today, +m[1]!)),
  );
  each(String.raw`\bnext week\b`, () => {
    // Its Monday, or its Friday.
    const monday = plusDays(today, 7 - ((dayOf(today).getUTCDay() + 6) % 7));
    return days(monday, plusDays(monday, 4));
  });
  each(
    String.raw`\b(?:(next|this|last|every|each)\s+)?(${WEEKDAYS.join("|")})\b`,
    (m) => {
      const which = m[1]?.toLowerCase();
      if (which === "last" || which === "every" || which === "each")
        return null;
      const target = WEEKDAYS.indexOf(m[2]!.toLowerCase());
      let ahead = (target - dayOf(today).getUTCDay() + 7) % 7;
      if (ahead === 0 && which !== "this") ahead = 7;
      const coming = plusDays(today, ahead);
      // "Next Friday" is the coming one to some, a week later to others.
      return which === "next"
        ? days(coming, plusDays(coming, 7))
        : days(coming);
    },
  );
  const named = (word: string, day: string, year: string | undefined) => {
    const month =
      MONTHS.findIndex((name) =>
        name.startsWith(word.toLowerCase().slice(0, 3)),
      ) + 1;
    const read = year
      ? realDay(+year, month, +day)
      : comingDay(today, month, +day);
    return {
      ...days(read),
      // "it may 3 times" is no month.
      ...(word === "may" ? { needs: "context" as const } : {}),
    };
  };
  each(
    String.raw`\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+of)?\s+(${MONTH})\b(?:,?\s+(\d{4})\b)?`,
    (m) => named(m[2]!, m[1]!, m[3]),
  );
  each(
    String.raw`\b(${MONTH})\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4})\b)?`,
    (m) => named(m[1]!, m[2]!, m[3]),
  );
  // Day first, as in India.
  each(
    String.raw`(?<![\w./-])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\w/-]|\.\d|\s+of\b)`,
    (m) => {
      const [day, month] = [+m[1]!, +m[2]!];
      if (m[3]) {
        const year = +m[3] < 100 ? 2000 + +m[3] : +m[3];
        return days(realDay(year, month, day));
      }
      return {
        ...days(comingDay(today, month, day)),
        needs: day === 24 && month === 7 ? "deadline" : "context",
      };
    },
  );
  return found;
}

const ALSO_A_DAY = new RegExp(
  String.raw`\b(?:(?:next|this|last|every|each)\s+)?(?:${WEEKDAYS.join("|")}|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b|\b(?:noon|midnight)\b`,
  "gi",
);

/**
 * Whether the words are a day or a time and nothing else ("tomorrow",
 * "5 Jan", "next Monday at 5 pm"): such words are nobody's name. A month
 * alone ("April") is not a day, and may be one.
 */
export function isOnlyDayOrTime(text: string): boolean {
  // "@sunday" is a username.
  if (text.includes("@")) return false;
  // Any day will do: only where the days stand is read.
  let rest = text;
  for (const { at, end } of daysIn(text, "2000-01-01").sort(
    (a, b) => b.at - a.at,
  )) {
    rest = `${rest.slice(0, at)} ${rest.slice(end)}`;
  }
  // Days the due-day reader leaves out on purpose ("last Monday" is no due
  // day) or does not know ("Fri", "noon"). "Sun" alone is a person's name.
  rest = rest.replace(ALSO_A_DAY, " ");
  rest = rest.replace(
    /\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|o'?clock|baje)(?![\p{L}\p{N}])|\b\d{1,2}:\d{2}\b/giu,
    " ",
  );
  if (rest === text) return false;
  return !/[\p{L}\p{N}]/u.test(
    rest.replace(
      /\b(?:on|at|by|the|in|morning|afternoon|evening|night)\b/gi,
      " ",
    ),
  );
}

/**
 * The due day these words give, relative to `today` (India's date).
 * `report`: they tell what is wrong, so "it broke today" gives none; only
 * "by Friday" and the like do.
 */
export function dueDayIn(
  text: string,
  today: string,
  {
    report = false,
    answer = false,
  }: {
    report?: boolean;
    /** They were asked when it is due: any day in the words is that day. */
    answer?: boolean;
  } = {},
): DueDay {
  const read: Array<
    Found & { deadline: boolean; follows: boolean; out: boolean }
  > = [];
  for (const one of daysIn(text, today).sort((a, b) => a.at - b.at)) {
    const before = text.slice(0, one.at);
    const after = text.slice(one.end);
    const until =
      /\btak$/i.test(text.slice(one.at, one.end)) || DEADLINE_AFTER.test(after);
    const last = read.at(-1);
    const goesOn =
      last !== undefined && !last.out && OR.test(text.slice(last.end, one.at));
    read.push({
      ...one,
      deadline:
        answer || DEADLINE.test(before) || until || (goesOn && last.deadline),
      follows: DAY_FOLLOWS.test(before) || (goesOn && last.follows),
      out:
        NOT_DUE.test(before) ||
        /^['’]s\b/.test(after) ||
        (until && WAS_FINE.test(after.split(/[.!?\n]/)[0]!)),
    });
  }
  const meant = read.filter(
    (one) =>
      !one.out &&
      (one.deadline ||
        (!report &&
          (one.needs === undefined ||
            (one.needs === "context" && one.follows)))),
  );
  // "Monday's class: slides by Friday": the deadline is the one.
  const deadlines = meant.filter((one) => one.deadline);
  const used = deadlines.length > 0 ? deadlines : meant;
  if (used.length === 0) return { kind: "none" };
  const days = [...new Set(used.flatMap((one) => one.days))].sort();
  const [day] = days;
  if (days.length !== 1 || used.some((one) => one.days.length !== 1)) {
    // "30 Feb" with nothing before it is not taken for a due day.
    return days.length === 0 && deadlines.length === 0
      ? { kind: "none" }
      : { kind: "unclear", days: days.slice(0, 4) };
  }
  const far = Date.parse(day!) - Date.parse(today) > FAR_DAYS * 86_400_000;
  const past = day! < today;
  const yearGiven = used.some((one) =>
    /\d{4}|\/\d{2}$/.test(text.slice(one.at, one.end)),
  );
  if (past) return { kind: "unclear", days: [] };
  if (!far || yearGiven) return { kind: "on", day: day! };
  return deadlines.length > 0
    ? { kind: "on", day: day!, check: true }
    : { kind: "unclear", days: [day!] };
}

/** The due day when it is clear, else null. */
export function findDueDate(text: string, today: string): string | null {
  const due = dueDayIn(text, today);
  return due.kind === "on" ? due.day : null;
}

const short = (name: string) => name.charAt(0).toUpperCase() + name.slice(1, 3);

/** "Mon 21 Dec", with the year when it is another one. */
export function dayLabel(day: string, today: string): string {
  const date = dayOf(day);
  const year =
    day.slice(0, 4) === today.slice(0, 4) ? "" : ` ${day.slice(0, 4)}`;
  return `${short(WEEKDAYS[date.getUTCDay()]!)} ${date.getUTCDate()} ${short(MONTHS[date.getUTCMonth()]!)}${year}`;
}
