/**
 * The words of the lesson search, cut the same way for what is stored and
 * for what is typed. PostgreSQL's own parser is not used: it keeps
 * `React.useEffect` and `src/app.js` as one word each, so neither
 * `useEffect` nor `app.js` would be found in them.
 */

/** Letters, digits and `_`, with the dots inside a name: `app.js`. */
const NAME = /[\p{L}\p{N}\p{M}_]+(?:\.[\p{L}\p{N}\p{M}_]+)*/gu;
/** Between the words of a name such as `useEffect`. */
const CAMEL_EDGE = /(?<=\p{Ll})(?=\p{Lu})/u;
/** Longer than any real word; PostgreSQL takes no word over 2 KB. */
const LONGEST_NAME = 100;
/** PostgreSQL counts a word's place no further than this. */
const LAST_PLACE = 16_383;

const namesIn = (text: string) =>
  (text.normalize("NFKC").match(NAME) ?? []).filter(
    (name) => name.length <= LONGEST_NAME,
  );

/** `React.useEffect`: [[react], [use, effect]]. */
const partsOf = (name: string) =>
  name
    .split(".")
    .map((part) => part.split(CAMEL_EDGE).map((word) => word.toLowerCase()));

/**
 * What a piece is found by, as a `tsvector`. A name is kept whole, without
 * its dots (`appjs`, as the other searches do), and by its parts. The
 * piece's own words have weight A; `following`, the start of the next piece,
 * is there so that words said across the border are found together.
 */
export function searchWords(own: string, following: string): string {
  const places = new Map<string, string[]>();
  let place = 1;
  const add = (word: string, at: number, weight: string) => {
    const known = places.get(word);
    const entry = `${Math.min(at, LAST_PLACE)}${weight}`;
    if (known) known.push(entry);
    else places.set(word, [entry]);
  };
  for (const [text, weight] of [
    [own, "A"],
    [following, ""],
  ] as const) {
    for (const name of namesIn(text)) {
      const parts = partsOf(name);
      const start = place;
      for (const words of parts) {
        if (words.length > 1) add(words.join(""), place, weight);
        for (const word of words) add(word, place++, weight);
      }
      if (parts.length > 1) add(parts.flat().join(""), start, weight);
    }
  }
  // A word holds only letters, digits and `_`, so it needs no escaping.
  return [...places].map(([word, at]) => `'${word}':${at.join(",")}`).join(" ");
}

export interface SearchQuery {
  /** Every word typed, as a `tsquery`. */
  all: string;
  /** At least one of them, said in the piece itself. */
  own: string;
}

/**
 * What is typed, for `searchWords`; null when it has no word. A name is
 * found whole, or said as its words one after the other: `useEffect` finds
 * "use effect", and `app.js` finds "app js" and "app dot js". The last word
 * may still be half typed.
 */
export function searchQuery(typed: string): SearchQuery | null {
  const names = namesIn(typed);
  if (names.length === 0) return null;
  const all: string[] = [];
  const own: string[] = [];
  names.forEach((name, index) => {
    const parts = partsOf(name);
    const words = parts.flat();
    const ways = [[words.join("")]];
    if (words.length > 1) ways.push(words);
    if (parts.length > 1)
      ways.push(parts.flatMap((part, at) => (at ? ["dot", ...part] : part)));
    const half = index === names.length - 1 && name.length > 1;
    const write = (firstWeight: string) =>
      `(${ways
        .map((way) =>
          way
            .map((word, at) => {
              const marks = `${half && at === way.length - 1 ? "*" : ""}${at === 0 ? firstWeight : ""}`;
              return `'${word}'${marks && `:${marks}`}`;
            })
            .join(" <-> "),
        )
        .join(" | ")})`;
    all.push(write(""));
    own.push(write("A"));
  });
  return { all: all.join(" & "), own: own.join(" | ") };
}
