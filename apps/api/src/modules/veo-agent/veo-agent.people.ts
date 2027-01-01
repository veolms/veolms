/**
 * Finding the person a message names, in code: exact, then close spellings.
 * The caller passes only people the sender may give work to, so a name that
 * is not in the list is never guessed at, and nobody else is ever shown.
 */

export interface DirectoryPerson {
  id: string;
  name: string;
  username?: string | null;
}

/** One name in the message and the people it can mean. */
export interface Mention<T extends DirectoryPerson = DirectoryPerson> {
  /** The words as written. */
  span: string;
  people: T[];
  /** Spelled differently from the person's name (a typo, a nickname). */
  fuzzy: boolean;
}

/** A mention and where in the message it stands. */
export interface PlacedMention<
  T extends DirectoryPerson = DirectoryPerson,
> extends Mention<T> {
  at: number;
  end: number;
  /** Written as a username: "@rahul". */
  tagged: boolean;
}

export type NameSearch<T extends DirectoryPerson = DirectoryPerson> =
  /** No name in the message: the sender means themselves, or nobody. */
  | { kind: "none" }
  /** One person. */
  | { kind: "one"; person: T; mention: Mention<T> }
  /** A name that fits several people (two Anurags): ask which. */
  | { kind: "ambiguous"; mention: Mention<T> }
  /** Several different names: Jev says who the work is for. */
  | { kind: "several"; mentions: Mention<T>[] }
  /** "for Zed" and nobody on the team is called that. */
  | { kind: "unknown"; name: string };

const STOP = new Set(
  (
    "a an the and or but for to of on in at by with from as is are was were be been " +
    "it this that these those i me my we you your he she they them his her our us " +
    "please pls kindly task tasks ticket tickets create make add raise open new " +
    "assign assigned give ask tell remind reminder todo today tomorrow tonight " +
    "urgent asap issue problem help support team video course page site app " +
    "can could would will should need want fix check update send call share " +
    "hi hello hey thanks thank ok okay yes no not there here when what why how " +
    "monday tuesday wednesday thursday friday saturday sunday january february " +
    "march april may june july august september october november december"
  ).split(" "),
);

const fold = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Words of a name or a message, folded to plain lower case letters/digits. */
export function wordsOf(value: string): string[] {
  return fold(value)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Edits to turn one word into another (Levenshtein), stopping past `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  let twoBack: number[] = [];
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(
        previous[j]! + 1,
        row[j - 1]! + 1,
        previous[j - 1]! + cost,
      );
      // Two letters swapped ("roa" for "rao") is one slip.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, (twoBack[j - 2] ?? Infinity) + 1);
      }
      row.push(value);
      best = Math.min(best, value);
    }
    if (best > max) return max + 1;
    twoBack = previous;
    previous = row;
  }
  return previous[b.length]!;
}

/** How many typos a word of this length may have and still be that name. */
const allowedTypos = (length: number) =>
  length >= 8 ? 2 : length >= 4 ? 1 : 0;

interface Candidate<T extends DirectoryPerson> {
  person: T;
  /** Every spelling that means this person: whole name, each part, username. */
  full: string;
  parts: string[];
  username: string | null;
}

function candidatesOf<T extends DirectoryPerson>(
  directory: readonly T[],
): Candidate<T>[] {
  return directory.map((person) => {
    const parts = wordsOf(person.name);
    return {
      person,
      full: parts.join(" "),
      parts,
      username: person.username ? fold(person.username) : null,
    };
  });
}

/**
 * The people a run of words can mean: the whole name or username exactly
 * (one person), a single part of a name (all who share it), or a close
 * spelling of one (only for words of four letters or more).
 */
function peopleFor<T extends DirectoryPerson>(
  words: string[],
  candidates: readonly Candidate<T>[],
): { people: T[]; fuzzy: boolean } | null {
  const phrase = words.join(" ");
  const whole = candidates.filter((one) => one.full === phrase);
  if (whole.length > 0)
    return { people: whole.map((one) => one.person), fuzzy: false };
  if (words.length > 1) {
    const slack = phrase.length >= 8 ? 1 : 0;
    // "rahul sharma" typed with a typo in either part: every part close.
    const close = candidates.filter(
      (one) =>
        one.parts.length === words.length &&
        words.every((word, i) => {
          const typos = Math.max(allowedTypos(word.length), slack);
          return editDistance(word, one.parts[i]!, typos) <= typos;
        }),
    );
    return close.length > 0
      ? { people: close.map((one) => one.person), fuzzy: true }
      : null;
  }
  const word = words[0]!;
  if (word.length < 2 || STOP.has(word)) return null;
  // A username that is also someone's first name means all who share it.
  const exact = candidates.filter(
    (one) => one.parts.includes(word) || one.username === word,
  );
  if (exact.length > 0)
    return { people: exact.map((one) => one.person), fuzzy: false };
  if (word.length < 4) return null;
  const typos = allowedTypos(word.length);
  const close = candidates.filter((one) =>
    one.parts.some(
      (part) => part.length >= 4 && editDistance(word, part, typos) <= typos,
    ),
  );
  return close.length > 0
    ? { people: close.map((one) => one.person), fuzzy: true }
    : null;
}

const MARKED_NAME =
  /\b(?:(?:task|todo|reminder)\s+for|assign(?:ed)?(?:\s+(?:this|it))?\s+to|give(?:\s+(?:this|it))?\s+to|ask|tell)\s+@?([A-Za-z]{3,})\b/gi;

const EMAIL = /[\p{L}\p{N}._+-]*[\p{L}\p{N}_]@[\p{L}\p{N}._-]+/gu;

/**
 * A username written in full: "@priya_dev", or "priya_dev" without the "@"
 * where no name is written like that. It is that person and nobody else.
 */
function byUsername<T extends DirectoryPerson>(
  token: { raw: string; at: number; tagged: boolean },
  candidates: readonly Candidate<T>[],
): PlacedMention<T> | null {
  if (!token.tagged && !/[\d._-]/.test(token.raw)) return null;
  // "@priya's" is Priya, "@priya.ops" is somebody else.
  const written = token.raw.replace(/'.*$/, "");
  for (const username of [written, written.replace(/[._-]+$/, "")]) {
    if (!token.tagged && !/[\d._-]/.test(username)) continue;
    const person = candidates.find(
      (one) => one.username === username.toLowerCase(),
    )?.person;
    if (!person) continue;
    return {
      span: username,
      people: [person],
      fuzzy: false,
      at: token.at,
      end: token.at + (token.tagged ? 1 : 0) + username.length,
      tagged: token.tagged,
    };
  }
  return null;
}

/**
 * Every run of words that can be somebody in `directory`, whatever it stands
 * for in the message. Longest run of words first (a whole name beats a first
 * name), left to right, no word used twice.
 */
export function findMentions<T extends DirectoryPerson>(
  text: string,
  directory: readonly T[],
): PlacedMention<T>[] {
  const candidates = candidatesOf(directory);
  // An e-mail address names nobody here.
  const words = text.replace(EMAIL, (address) => " ".repeat(address.length));
  const tokens = [...words.matchAll(/@?[\p{L}\p{N}][\p{L}\p{N}'._-]*/gu)].map(
    (match) => ({
      raw: match[0].replace(/^@/, ""),
      at: match.index,
      end: match.index + match[0].replace(/['.-]+$/, "").length,
      tagged: match[0].startsWith("@"),
    }),
  );
  const mentions: PlacedMention<T>[] = [];
  let i = 0;
  while (i < tokens.length) {
    const handle = byUsername(tokens[i]!, candidates);
    if (handle) {
      mentions.push(handle);
      i += 1;
      continue;
    }
    let used = 1;
    for (let size = Math.min(3, tokens.length - i); size >= 1; size -= 1) {
      const slice = tokens.slice(i, i + size);
      const words = slice.flatMap((token) => wordsOf(token.raw));
      if (words.length !== size) continue;
      const hit = peopleFor(words, candidates);
      if (hit) {
        mentions.push({
          span: slice.map((token) => token.raw).join(" "),
          people: hit.people,
          fuzzy: hit.fuzzy,
          at: slice[0]!.at,
          end: slice.at(-1)!.end,
          tagged: slice[0]!.tagged,
        });
        used = size;
        break;
      }
    }
    i += used;
  }
  return mentions;
}

/** "assign to Zorbo": a name after such words that nobody here has. */
export function unknownNameIn(
  text: string,
  directory: readonly DirectoryPerson[],
): string | null {
  const candidates = candidatesOf(directory);
  return (
    [...text.matchAll(MARKED_NAME)]
      .map((match) => match[1]!)
      // A name is written with a capital: "task for Zorbo", not "task for later".
      .filter((name) => /^[A-Z]/.test(name))
      .find(
        (name) =>
          !STOP.has(fold(name)) && !peopleFor(wordsOf(name), candidates),
      ) ?? null
  );
}

/** Looks through a message for names of people in `directory`. */
export function searchNames<T extends DirectoryPerson>(
  text: string,
  directory: readonly T[],
  selfId: string,
): NameSearch<T> {
  const mentions: Mention<T>[] = findMentions(text, directory);
  // Naming yourself ("me", or your own name) is no one else.
  const others = mentions.filter(
    (mention) =>
      !(mention.people.length === 1 && mention.people[0]!.id === selfId),
  );
  if (others.length === 0) {
    const named = unknownNameIn(text, directory);
    if (named && mentions.length === 0) return { kind: "unknown", name: named };
    return { kind: "none" };
  }
  const distinct = new Map(
    others.flatMap((mention) => mention.people).map((p) => [p.id, p]),
  );
  if (others.length === 1) {
    const mention = others[0]!;
    return mention.people.length === 1
      ? { kind: "one", person: mention.people[0]!, mention }
      : { kind: "ambiguous", mention };
  }
  // The same person named twice is still one person.
  if (distinct.size === 1 && others.every((m) => m.people.length === 1)) {
    return {
      kind: "one",
      person: [...distinct.values()][0]!,
      mention: others[0]!,
    };
  }
  return { kind: "several", mentions: others };
}
