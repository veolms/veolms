/**
 * Whether a message holds one request or several. Steps to see a problem,
 * its details and a list nobody called tasks stay one; what only may be
 * several is cut into parts here, and Jev says whether each begins another
 * matter. Words are never dropped.
 */

const BULLET = /^(\s*)(?:[-*•]|\d{1,2}[.)])\s+(.*\S)\s*$/;

export interface MessageItems {
  /** What all items share: the lines around the list ("Tasks for Rahul:"). */
  preamble: string;
  items: string[];
  /** There were more items than the agent takes in one message. */
  truncated: boolean;
}

interface List {
  /** The lines before it, and those after it that belong to all of it. */
  head: string;
  tail: string;
  items: string[];
}

const THANKS = /^\W*(?:thanks?|thank\s+you|thx|regards|please\s+help)\b/i;
/** Lines that only say thanks: anything more ("…, by Friday") is kept. */
const ONLY_THANKS =
  /^(?:\W*(?:(?:many|best|kind|warm)\s+)?(?:thanks?|thank\s+you|thx|regards|please\s+help(?:\s+(?:me|us))?|cheers|dhanyavaad|dhanyavad|shukriya)(?:\s+(?:a\s+lot|so\s+much|very\s+much|in\s+advance|again|team|all|sir|veo|you|bhai))*\W*)+$/i;

/** The list in a message; a line under a bullet, or deeper, is part of it. */
function listIn(text: string): List | null {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((line) => BULLET.test(line));
  if (first === -1) return null;
  const depth = BULLET.exec(lines[first]!)![1]!.length;
  const items: string[] = [];
  const tail: string[] = [];
  let ended = false;
  let gap = false;
  for (const line of lines.slice(first)) {
    const bullet = BULLET.exec(line);
    if (!line.trim()) {
      gap = true;
      continue;
    }
    if (bullet && bullet[1]!.length <= depth) {
      ended = false;
      items.push(bullet[2]!);
    } else if (ended || (gap && !/^\s/.test(line))) {
      ended = true;
      tail.push(line.trim());
    } else {
      items.push(`${items.pop()!}\n${line.trimEnd()}`);
    }
    gap = false;
  }
  return items.length < 2
    ? null
    : {
        head: lines.slice(0, first).join("\n").trim(),
        tail: tail.join("\n"),
        items,
      };
}

/** A list, whatever it holds: such a message waits for no other. */
export const hasList = (text: string) => listIn(text) !== null;

const GREETING =
  /^[^\p{L}\p{N}]*(?:(?:hi|hey|hello|hii+|namaste|dear|good\s+(?:morning|afternoon|evening))\b[^\n:]{0,30})?[^\p{L}\p{N}]*$/iu;
/** "Tasks for Rahul:", "I have two problems:", "For Rahul:". */
const TASKS_FOLLOW =
  /\b(?:tasks|to-?dos|things|issues|problems|bugs|requests|ideas|suggestions|reports|errors|complaints)\b|^(?:for\s+)?@[\w.]+\W*$|^(?:for|assign\s+to)\s+\p{Lu}\S*(?:\s+\p{Lu}\S*)?\W*$/iu;
/** Of those, the ones that speak of what is wrong: steps may follow them. */
const TROUBLES_FOLLOW =
  /\b(?:issues|problems|bugs|errors|complaints|reports)\b/i;
const STEPS_FOLLOW =
  /\b(?:steps?|reproduc\w*|how\s+to|when\s+i|what\s+i\s+did|i\s+did|kaise)\b/i;
/** What a person does on a page, on the way to a problem. */
const STEP =
  /^(?:(?:i|we|you|then|now|next|first|and|just|please|when\s+i|after\s+that)\s+)*(?:go(?:es|ing)?|went|open(?:ed)?|click(?:ed)?|tap(?:ped)?|press(?:ed)?|log(?:ged)?\s*-?(?:in|out)|sign(?:ed)?\s*-?(?:in|up|out)|select(?:ed)?|choose|chose|type[d]?|enter(?:ed)?|scroll(?:ed)?|visit(?:ed)?|navigate[d]?|play(?:ed)?|refresh(?:ed)?|reload(?:ed)?|wait(?:ed)?|start(?:ed)?|try|tried|hit)\b/i;
/** Only an account of one thing goes on like this. */
const GOES_ON =
  /^(?:then|after\s+that|finally|expected|actual(?:ly)?|result|observed|see\s+(?:the\s+)?error|error\s+(?:shows|appears))\b/i;

/** What a person does to something, in a list of steps or of tasks. */
const ACTION =
  /^(?:(?:i|we|you|then|now|next|first|and|just|please)\s+)*(?:upload|save|add|create|make|edit|change|delete|remove|submit|search|close|switch|turn|move|drag|drop|copy|paste|download|install|join|watch|pick|write|fill|record|attach|send|post|share|join|check|set|use|run|launch|swipe|hover|fix|repair|resolve|solve|investigate|debug|find|tell|ask|update|improve)\b/i;
/** The same in Hindi and Hinglish, where the verb comes last. */
const ACTION_HINDI =
  /(?:\b(?:khol(?:o|na|e|ein|iye)|(?:kar|jaa?|dabaa?|chalaa?|likh|daa?l|bhar|chun)(?:o|na|e|ein|iye)|kare(?:n|in)|jaayein)|(?:खोल|कर|जा|दबा|चला|लिख|डाल|भर|चुन)(?:ें|ो|ओ|एं|एँ|ना|िए|िये))[\s.।]*$/iu;
/** What they saw then. */
const SEEN =
  /\b(?:crash\w*|blank|black|white\s+screen|errors?|fails?|failed|nothing\s+happens|fr(?:ee|o)z\w*|stuck|hangs?|stops?|stopped|disappears?|vanish\w*|goes|shows?|appears?|not|never|\w+n['’]t|nahi|nahin|nhi|aa\s+jaa?t[ai]|ho\s+jaa?t[ai]|aata|aati)\b|(?:नहीं|नही|खाली|एरर|क्रैश|दिखत|जात[ाी]|रुक|बंद)/iu;

const acts = (item: string) =>
  STEP.test(item) || ACTION.test(item) || ACTION_HINDI.test(item);

/** Two things done, or more, and only then what was seen. */
const stepsThenResult = (items: readonly string[]) => {
  const result = items.findIndex((item) => !acts(item));
  return (
    result >= 2 &&
    SEEN.test(items[result]!) &&
    !items.slice(result).some((item) => acts(item))
  );
};

const isSteps = (items: readonly string[]) =>
  items.some((item) => GOES_ON.test(item)) ||
  stepsThenResult(items) ||
  items.filter((item) => STEP.test(item)).length * 2 >= items.length;

const whole = (text: string): MessageItems => ({
  preamble: "",
  items: [text.trim()],
  truncated: false,
});

const separate = ({ head, tail, items }: List, max: number): MessageItems => ({
  preamble: [head, ONLY_THANKS.test(tail) ? "" : tail]
    .filter(Boolean)
    .join("\n"),
  items: items.slice(0, max),
  truncated: items.length > max,
});

/**
 * The requests a message clearly holds: a list with nothing but a greeting
 * or "Tasks for …:" before it is several. Everything else is one.
 */
export function splitItems(text: string, max: number): MessageItems {
  const list = listIn(text);
  if (!list) return whole(text);
  const header = list.head.split("\n").at(-1)!.trim();
  if (STEPS_FOLLOW.test(header)) return whole(text);
  if (TROUBLES_FOLLOW.test(header) && stepsThenResult(list.items))
    return whole(text);
  if (TASKS_FOLLOW.test(header)) return separate(list, max);
  return GREETING.test(header) && !isSteps(list.items)
    ? separate(list, max)
    : whole(text);
}

/** A sentence that goes over to another matter. */
const ANOTHER =
  /(?<=[.!?।\n])\s*(?=(?:and\s+)?(?:also|another\s+(?:problem|issue|thing|one|bug)|one\s+more\s+(?:thing|problem|issue)|second(?:ly|\s+(?:problem|issue|thing))|separately|apart\s+from\s+(?:this|that)|besides|additionally|aur\s+ek|ek\s+aur|d(?:u|oo)sr[aeiy])\b)/i;

/** Short sentences that each say something is wrong. */
const TROUBLE =
  /\b(?:fails?|failed|failing|blank|broken|crash\w*|errors?|missing|stuck|wrong|locked|not|never|no|\w+n['’]t|nahi|nahin|nhi)\b|नहीं|नही|एरर/iu;
function troublesIn(text: string): string[] {
  const sentences = text
    .split(/(?<=[.!?।])\s+/)
    .map((one) => one.trim())
    .filter(Boolean);
  return sentences.length > 1 &&
    sentences.length <= 4 &&
    sentences.every((one) => TROUBLE.test(one))
    ? sentences
    : [];
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

/**
 * Where a message that is not clearly several may begin another matter: a
 * paragraph, a bullet, a sentence with "Also, …", or a few sentences that
 * each say something is wrong. Null when nowhere.
 */
export function partsOf(text: string, max: number): MessageItems | null {
  const list = listIn(text);
  if (list) {
    const header = list.head.split("\n").at(-1)!;
    if (STEPS_FOLLOW.test(header) || isSteps(list.items)) return null;
  }
  const troubles = list ? [] : troublesIn(text);
  const found = list
    ? list.items
    : troubles.length > 0
      ? troubles
      : text
          .split(/\n\s*\n/)
          .flatMap((paragraph) => paragraph.split(ANOTHER))
          .map((part) => part.trim())
          .filter(Boolean);
  // A greeting, a few words or "Thanks" belong to what is beside them.
  const parts: string[] = [];
  let opening = "";
  for (const part of found) {
    const few = troubles.length > 0 ? 2 : 3;
    if (!list && (words(part) < few || THANKS.test(part))) {
      if (parts.length > 0) parts.push(`${parts.pop()!}\n${part}`);
      else opening = opening ? `${opening}\n${part}` : part;
      continue;
    }
    const full = opening ? `${opening}\n${part}` : part;
    opening = "";
    // The last one the agent takes has all the rest.
    if (parts.length < max) parts.push(full);
    else parts.push(`${parts.pop()!}\n${full}`);
  }
  if (parts.length < 2) return null;
  return {
    preamble: list ? [list.head, list.tail].filter(Boolean).join("\n") : "",
    items: parts,
    truncated: false,
  };
}

/** The parts as Jev reads them, each with its number. */
export const numbered = ({ preamble, items }: MessageItems) =>
  [preamble, ...items.map((item, index) => `[Part ${index + 1}] ${item}`)]
    .filter(Boolean)
    .join("\n");

/** This sure a part is about something else than what comes before it. */
const SURE_SEPARATE = 0.8;

export const partQuestions = (parts: MessageItems) =>
  Object.fromEntries(
    parts.items.slice(1).map((_, index) => [
      `part_${index + 2}`,
      {
        type: "choice" as const,
        instructions: `Is part ${index + 2} of the message a problem or request of its own?`,
        options: {
          same: "It goes on about the same matter as the parts before it: a step, a detail, a cause, an example or a result.",
          separate:
            "It is a different matter, which could be solved while the others are not.",
          unclear: "It could be either.",
        },
      },
    ]),
  );

type Answers = Record<
  string,
  { type: string; probabilities?: Record<string, number> }
>;

/** The parts Jev is sure of, the others joined to the one before. */
export function readParts(parts: MessageItems, answers: Answers): MessageItems {
  const items: string[] = [];
  for (const [index, part] of parts.items.entries()) {
    const sure = answers[`part_${index + 1}`]?.probabilities?.["separate"] ?? 0;
    if (index === 0 || sure >= SURE_SEPARATE) items.push(part);
    else items.push(`${items.pop()!}\n${part}`);
  }
  return { ...parts, items };
}
