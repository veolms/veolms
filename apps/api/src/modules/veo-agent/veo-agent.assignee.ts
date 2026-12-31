import {
  findMentions,
  unknownNameIn,
  type DirectoryPerson,
  type PlacedMention,
} from "./veo-agent.people.ts";

/**
 * Who a task is for, from its words. A name counts only where work is handed
 * to somebody ("task for Rahul", "ask Rahul", "Rahul, please…"): "add a dark
 * mode" and "mark it as done" name nobody, whoever is on the team.
 */
export type Assignee<T extends DirectoryPerson = DirectoryPerson> =
  /** Nobody is named: it goes to the owner of its area. */
  | { kind: "none" }
  | { kind: "self" }
  /** They say that nobody has it yet. */
  | { kind: "nobody" }
  | { kind: "one"; person: T; span: string }
  /** Somebody is meant, but not clearly who. */
  | {
      kind: "ask";
      why: "shared" | "close" | "several" | "maybe";
      span: string;
      people: T[];
    }
  /** A name nobody on the team has. */
  | { kind: "unknown"; name: string };

/** Right before a name: this is who gets it. */
const HANDS_TO =
  /\b(?:(?:tasks?|to-?dos?|reminders?|jobs?|work)\s+for|(?:re)?assign(?:ed)?(?:\s+(?:this|it|that|these|them))?(?:\s+tasks?)?(?:\s+to)?|(?:give|hand|pass)(?:\s+(?:this|it|that|these|them))?(?:\s+over)?\s+to|assignee\s*:?|owner\s*:|ask|tell|remind)\s+$/i;
/** Those of them that nothing but a person can follow. */
const ONLY_A_PERSON =
  /\b(?:(?:re)?assign(?:ed)?(?:\s+\S+){0,2}\s+to|(?:give|hand|pass)(?:\s+\S+){0,2}\s+to|assignee\s*:?|owner\s*:)\s+$/i;
/** Only a greeting or "please" before the name, in its sentence. */
const OPENS =
  /(?:^|[.!?\n]\s*)(?:(?:hi|hey|hello|ok|okay|please|pls|kindly)\b[\s,]*)*$/i;
/** Right after a name that opens a sentence: they are spoken to. */
const SPOKEN_TO =
  /^\s*(?:[:,]|-\s|(?:should|must|needs?\s+to|has\s+to|have\s+to|will|please|pls|kindly|can\s+you|could\s+you|to)\b)/i;
/** "Priya ko assign karo": it is given to them, wherever the name stands. */
const KO_GIVES =
  /^\s*ko\b[^.!?,\n]{0,40}?\b(?:assign\w*|de\s*do|de\s*dena|dena|saunp\w*|bol(?:o|\s*do|na)|bata(?:o|\s*do|na)|kaho|keh\s*do)\b/i;
/** "Rahul ko login theek karna hai": theirs, unless something fails there. */
const KO_WORKS =
  /^\s*ko\b(?![^.!?\n]*\b(?:nahi|nahin|nhi|error|par|lekin|but)\b)[^.!?\n]*\bkarn[ai]\s+(?:hai|hoga|padega|chahiye)\b/i;
/** Right before a name, or after it: not this one. */
const NOT_THEM =
  /\b(?:(?:don['’]?t|do\s+not|never)\s+(?:re)?(?:assign|give|hand|pass|ask|tell|remind)(?:\s+(?:this|it|that|these|them|tasks?|over|to))*|(?:not|except|instead\s+of)(?:\s+(?:to|for))?)\s+$/i;
const NOT_THEM_AFTER = /^\s*ko\b[^.!?,\n]{0,30}\b(?:mat|na)\b/i;
/** "Priya or me", "me and Priya". */
const WITH_ME = /^\s*(?:,|and|&|or|aur|ya|\/)\s*(?:me|myself)\b/i;
const ME_WITH = /\b(?:me|myself)\s*(?:,|and|&|or|aur|ya|\/)\s*$/i;
/** Between two names that get it together. */
const AND = /^\s*(?:,|and|&|or|aur|ya|\/)\s*$/i;

const TO_SELF =
  /\b(?:(?:tasks?|to-?dos?|reminders?)\s+for|(?:re)?assign(?:ed)?(?:\s+(?:this|it|that))?(?:\s+to)?|give(?:\s+(?:this|it|that))?\s+to|remind)\s+(?:me|myself)\b|\b(?:for|by)\s+myself\b|\bmy\s+own\s+(?:task|to-?do|list)\b|\bi(?:['’]ll|\s+will|\s+have\s+to|\s+need\s+to|\s+must|\s+should)\s+(?!be\b|get\b|not\b)|\bmujhe\s+yaad\b/i;
const NOBODY =
  /\b(?:unassigned|don['’]?t\s+assign|(?:for|to)\s+(?:nobody|no\s*one)|(?:nobody|no\s*one)\s+yet)\b/i;

/** "assign to @priya_dev", and nobody here is called that. */
const unknownTagIn = (text: string, directory: readonly DirectoryPerson[]) =>
  [...text.matchAll(/@[A-Za-z0-9][A-Za-z0-9._-]*[A-Za-z0-9]/g)].find(
    (match) =>
      HANDS_TO.test(text.slice(0, match.index)) &&
      !findMentions(match[0], directory).some(({ tagged }) => tagged),
  )?.[0] ?? null;

const distinct = <T extends DirectoryPerson>(
  mentions: ReadonlyArray<PlacedMention<T>>,
) => [
  ...new Map(
    mentions.flatMap(({ people }) => people).map((one) => [one.id, one]),
  ).values(),
];

const capital = (span: string) => /^\p{Lu}/u.test(span);

/** What several clear mentions come to: one person, or a question. */
function settle<T extends DirectoryPerson>(
  meant: ReadonlyArray<PlacedMention<T>>,
  selfId: string,
  self: boolean,
): Assignee<T> {
  const [first] = meant;
  const people = distinct(meant);
  if (!first || (people.length === 1 && people[0]!.id === selfId)) {
    return { kind: "self" };
  }
  if (meant.length === 1 && !self && !first.fuzzy && people.length > 1) {
    return { kind: "ask", why: "shared", span: first.span, people };
  }
  if (meant.length > 1 && people.length > 1) {
    return { kind: "ask", why: "several", span: first.span, people };
  }
  if (self) return { kind: "ask", why: "several", span: first.span, people };
  return first.fuzzy || people.length > 1
    ? { kind: "ask", why: "close", span: first.span, people }
    : { kind: "one", person: people[0]!, span: first.span };
}

/** Who a message gives its work to. */
export function assigneeIn<T extends DirectoryPerson>(
  text: string,
  directory: readonly T[],
  selfId: string,
  /** Their report of what is wrong: a name in passing is not asked about. */
  { report = false }: { report?: boolean } = {},
): Assignee<T> {
  const meant: PlacedMention<T>[] = [];
  const inPassing: PlacedMention<T>[] = [];
  const ruledOut: PlacedMention<T>[] = [];
  let last: PlacedMention<T> | null = null;
  let withMe = false;
  for (const mention of findMentions(text, directory)) {
    const before = text.slice(0, mention.at);
    const after = text.slice(mention.end);
    const { span, fuzzy, tagged } = mention;
    if (NOT_THEM.test(before) || NOT_THEM_AFTER.test(after)) {
      if (!fuzzy || capital(span)) ruledOut.push(mention);
      last = null;
      continue;
    }
    const together: boolean =
      last !== null &&
      meant.at(-1) === last &&
      AND.test(text.slice(last.end, mention.at));
    last = mention;
    const handed = HANDS_TO.test(before);
    const orMe = ME_WITH.test(before) && TO_SELF.test(before);
    const spokenTo =
      (OPENS.test(before) && (SPOKEN_TO.test(after) || KO_WORKS.test(after))) ||
      KO_GIVES.test(after) ||
      orMe;
    // "Task for dark mode" is not for Mark; "task for Rahull: …" is close.
    const looksLikeName =
      !fuzzy ||
      capital(span) ||
      ONLY_A_PERSON.test(before) ||
      /^\s*(?:$|:|to\b)/.test(after);
    if (tagged || (handed && looksLikeName)) meant.push(mention);
    else if (together && (!fuzzy || capital(span))) meant.push(mention);
    else if (spokenTo && (!fuzzy || /\s/.test(span))) meant.push(mention);
    else if (!fuzzy) inPassing.push(mention);
    if (meant.at(-1) === mention && WITH_ME.test(after)) withMe = true;
  }
  const self = withMe || TO_SELF.test(text);
  if (meant.length > 0) return settle(meant, selfId, self);
  if (self) return { kind: "self" };
  // Not them: nobody else is said, and the area's owner may be them.
  if (ruledOut.length > 0) {
    return { kind: "ask", why: "maybe", span: ruledOut[0]!.span, people: [] };
  }
  if (NOBODY.test(text)) return { kind: "nobody" };
  const tag = unknownTagIn(text, directory);
  if (tag) return { kind: "unknown", name: tag };
  const name = unknownNameIn(text, directory);
  if (name) return { kind: "unknown", name };
  if (report) return { kind: "none" };
  // "Fix the login page, Rahul": likely, not sure. "mark" is just a word.
  const maybe = inPassing.filter(
    ({ span, at, people }) =>
      !people.some((one) => one.id === selfId) &&
      (/\s/.test(span) || (capital(span) && !OPENS.test(text.slice(0, at)))),
  );
  return maybe.length > 0
    ? {
        kind: "ask",
        why: "maybe",
        span: maybe[0]!.span,
        people: distinct(maybe),
      }
    : { kind: "none" };
}

/** Who a typed answer to "Who should do this?" names. */
export function assigneeAnswered<T extends DirectoryPerson>(
  answer: string,
  directory: readonly T[],
  selfId: string,
): Assignee<T> {
  if (/^\W*(?:nobody|no\s*one|none|leave\s+it)\b/i.test(answer)) {
    return { kind: "nobody" };
  }
  const mentions = findMentions(answer, directory);
  const exact = mentions.filter(({ fuzzy }) => !fuzzy);
  const self = /\b(?:me|myself|mujhe|main)\b/i.test(answer);
  if (mentions.length > 0) {
    return settle(exact.length > 0 ? exact : mentions, selfId, self);
  }
  if (self) return { kind: "self" };
  const words = answer.trim().replace(/[.!?।]+$/u, "");
  return words && words.split(/\s+/).length <= 3
    ? { kind: "unknown", name: words }
    : { kind: "none" };
}
