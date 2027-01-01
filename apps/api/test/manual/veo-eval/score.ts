import type { Outcome, TestMessage } from "./messages.ts";

/** What Veo would do with one message. */
export interface Decided {
  outcome: Outcome;
  category: string | null;
  /** Which of the person's earlier tickets it took the words to be about. */
  ticket: number | null;
}

export interface Row {
  message: TestMessage;
  decided: Decided;
  /** How long Jev took; null when no AI was asked. */
  ms: number | null;
}

export interface Share {
  right: number;
  of: number;
}

export interface Report {
  outcome: Share;
  category: Share;
  /** Payment, access and sign-in problems that became a ticket. */
  reach: Share;
  /** Tickets made from words that are not worth one: lower is better. */
  junk: Share;
  followUps: Share;
  byLanguage: Record<string, Share>;
  /** 50 and 95 of 100 calls were faster than this. */
  ms: { p50: number; p95: number } | null;
  wrong: Array<{ id: string; expected: string; got: string }>;
}

export const outcomeRight = ({ message, decided }: Row) =>
  message.expect.outcome.includes(decided.outcome);

/** Only a card has a category to be right or wrong about. */
const hasCategory = ({ message, decided }: Row) =>
  message.expect.category.length > 0 &&
  outcomeRight({ message, decided, ms: null }) &&
  decided.category !== null;

const categoryRight = ({ message, decided }: Row) =>
  message.expect.category.includes(decided.category ?? "");

const share = (rows: Row[], right: (row: Row) => boolean): Share => ({
  right: rows.filter(right).length,
  of: rows.length,
});

const at = (sorted: number[], part: number) =>
  sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] ?? 0;

export function report(rows: Row[]): Report {
  const times = rows
    .flatMap((row) => (row.ms === null ? [] : [row.ms]))
    .sort((a, b) => a - b);
  const isWrong = (row: Row) =>
    !outcomeRight(row) ||
    (hasCategory(row) && !categoryRight(row)) ||
    row.message.expect.ticket !== row.decided.ticket;
  const named = (outcome: string, category: string, ticket: number | null) =>
    [outcome, category, ticket === null ? "" : `ticket ${ticket}`]
      .filter(Boolean)
      .join(" / ");
  return {
    outcome: share(rows, outcomeRight),
    category: share(rows.filter(hasCategory), categoryRight),
    reach: share(
      rows.filter((row) => row.message.expect.mustReach),
      (row) => row.decided.outcome === "ticket",
    ),
    junk: share(
      rows.filter((row) => row.decided.outcome === "ticket"),
      (row) => row.message.expect.junk,
    ),
    followUps: share(
      rows.filter((row) => row.message.tickets.length > 0),
      (row) => row.message.expect.ticket === row.decided.ticket,
    ),
    byLanguage: Object.fromEntries(
      [...new Set(rows.map((row) => row.message.lang))].map((lang) => [
        lang,
        share(
          rows.filter((row) => row.message.lang === lang),
          (row) => !isWrong(row),
        ),
      ]),
    ),
    ms: times.length ? { p50: at(times, 0.5), p95: at(times, 0.95) } : null,
    wrong: rows.filter(isWrong).map(({ message, decided }) => ({
      id: message.id,
      expected: named(
        message.expect.outcome.join(" or "),
        message.expect.category.join(" or "),
        message.expect.ticket,
      ),
      got: named(decided.outcome, decided.category ?? "", decided.ticket),
    })),
  };
}
