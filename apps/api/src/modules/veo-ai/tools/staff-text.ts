/**
 * Staff write about learners in team chats, tasks and notes ("refund Riya,
 * riya@..."). Before such a text goes to an AI app, emails and phone numbers
 * are taken out and a learner's @username becomes this person's code for
 * them (chat-first design 3.9). A plain first name cannot be told from any
 * other word and stays.
 */
/** What forwarding a task writes in the two people's chat (tasks.chat-sync.ts):
 * its title can be a learner's words, so only this much of it is given. */
const TASK_CARD = /^Task #\d+ forwarded to you/u;
export const isTaskCard = (body: string) => TASK_CARD.test(body);
export const withoutTaskTitle = (body: string) =>
  TASK_CARD.exec(body)?.[0] ?? body;

type CodesOf = (usernames: readonly string[]) => Promise<Map<string, string>>;

// One pass, first match wins: ids and dates are named before phone numbers, so
// that their digits are never read as one, but after emails, which can start
// with a date.
const PARTS = new RegExp(
  [
    /(?<email>[\w.+%-]{1,64}@[a-z0-9.-]{1,255}\.[a-z]{2,})/,
    /(?<keep>[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?)/,
    /(?<![\w.])@(?<username>[\w.-]{2,29}[\w-])/,
    /(?<phone>(?<!\w)\+?\d(?:[ .()-]{0,3}\d){9,14}(?!\w))/,
  ]
    .map((part) => part.source)
    .join("|"),
  "giu",
);

/** Our own marks, never text: a next page or an id is all digits at times. */
const isMark = (key: string) => /(?:^id|Id|Ids|[cC]ursor)$/u.test(key);

const usernamesIn = (text: string) =>
  [...text.matchAll(PARTS)].flatMap(
    (match) => match.groups?.username?.toLowerCase() ?? [],
  );

const scrubText = (text: string, codes: Map<string, string>) =>
  text.replace(PARTS, (whole, ...rest) => {
    const found = rest.at(-1) as Record<string, string | undefined>;
    if (found.email) return "[email hidden]";
    if (found.phone) return "[phone hidden]";
    const code = found.username && codes.get(found.username.toLowerCase());
    return code ? `@${code}` : whole;
  });

function mapText(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((item) => mapText(item, change));
  if (!value || typeof value !== "object" || value instanceof Date)
    return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      isMark(key) ? inner : mapText(inner, change),
    ]),
  );
}

/** Every text in it without learners' details. `codesOf` gets usernames in
 * small letters and answers only for learners. */
export async function scrubbed(
  value: unknown,
  codesOf: CodesOf,
): Promise<unknown> {
  const names = new Set<string>();
  mapText(value, (text) => {
    for (const name of usernamesIn(text)) names.add(name);
    return text;
  });
  const codes = names.size ? await codesOf([...names]) : new Map();
  return mapText(value, (text) => scrubText(text, codes));
}

/** Whether an AI app reads this text as it is. If not, what it sends back
 * must not replace it: "[email hidden]" would be saved over the email. */
export const hidesNothing = async (
  text: string,
  codesOf: CodesOf,
): Promise<boolean> => (await scrubbed(text, codesOf)) === text;
