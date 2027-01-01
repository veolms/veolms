/**
 * The test messages: one JSON object a line, in a file kept outside this
 * repository, because some come from real people.
 *
 *   {"id":"en-pay-1","lang":"en","from":"learner","text":"…",
 *    "expect":{"outcome":"ticket","category":["payment"],"mustReach":true}}
 *
 * `expect.outcome` and `expect.category` take one value or a list when more
 * than one is right.
 */
export const OUTCOMES = ["ticket", "task", "message", "talk", "ask"] as const;
/**
 * - ticket, task, message: a card of that kind
 * - talk: an answer, nothing is made
 * - ask: a question first, as the words are not enough or mean nothing
 */
export type Outcome = (typeof OUTCOMES)[number];

export const LANGUAGES = ["en", "hi", "hinglish"] as const;

export interface TestMessage {
  id: string;
  lang: (typeof LANGUAGES)[number];
  from: "learner" | "team";
  text: string;
  /** Titles of requests this person sent before, open ones. */
  tickets: Array<{ title: string; category: string }>;
  expect: {
    outcome: Outcome[];
    category: string[];
    /** Which of `tickets` it is about, from 0. */
    ticket: number | null;
    /** A payment, access or sign-in problem: it has to reach the team. */
    mustReach: boolean;
    /** Nothing in it is worth a ticket. */
    junk: boolean;
  };
}

const listOf = (value: unknown): string[] =>
  value === undefined
    ? []
    : Array.isArray(value)
      ? value.map(String)
      : [String(value)];

const oneOf = <T extends string>(
  value: unknown,
  allowed: readonly T[],
  name: string,
): T => {
  if (!allowed.includes(value as T))
    throw new Error(`${name} must be one of ${allowed.join(", ")}`);
  return value as T;
};

function readOne(line: string): TestMessage {
  const raw = JSON.parse(line) as Record<string, unknown>;
  const expect = (raw["expect"] ?? {}) as Record<string, unknown>;
  const { id, text } = raw;
  if (typeof id !== "string" || !id) throw new Error("id is missing");
  if (typeof text !== "string" || !text.trim())
    throw new Error("text is missing");
  const outcome = listOf(expect["outcome"]).map((one) =>
    oneOf(one, OUTCOMES, "expect.outcome"),
  );
  if (!outcome.length) throw new Error("expect.outcome is missing");
  const tickets = (raw["tickets"] ?? []) as TestMessage["tickets"];
  const ticket = (expect["ticket"] ?? null) as number | null;
  if (ticket !== null && !tickets[ticket])
    throw new Error("expect.ticket is not one of the tickets");
  return {
    id,
    lang: oneOf(raw["lang"], LANGUAGES, "lang"),
    from: oneOf(raw["from"], ["learner", "team"] as const, "from"),
    text,
    tickets,
    expect: {
      outcome,
      category: listOf(expect["category"]),
      ticket,
      mustReach: expect["mustReach"] === true,
      junk: expect["junk"] === true,
    },
  };
}

/** Every message of the file. A wrong line is named by number, not shown. */
export function readMessages(file: string): TestMessage[] {
  const seen = new Set<string>();
  return file
    .split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => line)
    .map(({ line, number }) => {
      try {
        const message = readOne(line);
        if (seen.has(message.id)) throw new Error("this id is used twice");
        seen.add(message.id);
        return message;
      } catch (error) {
        const why =
          error instanceof SyntaxError ? "not valid JSON" : String(error);
        throw new Error(`Line ${number}: ${why}`, { cause: error });
      }
    });
}
