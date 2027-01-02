import pg from "pg";
import type { QueryResult } from "pg";

/**
 * Lets Postgres plan a query once per connection instead of on every run.
 * node-postgres prepares a statement only when the query has a name, and
 * Kysely never gives one, so the connection class below names the texts that
 * are run often.
 */

/**
 * A text is named after this many uses inside one window, so a one-off text
 * (a list filter of 87 values, a search with an unusual mix of conditions)
 * never stays in Postgres's memory.
 */
export const PREPARE_AFTER_USES = 10;
export const PREPARE_WINDOW_MS = 60_000;
/** Bounds the memory of the counting itself. */
export const MAX_COUNTED_TEXTS = 5_000;
/**
 * Names given in the life of the process. Every connection keeps its own plan
 * of every named text it has run, so this bounds Postgres's memory.
 */
export const MAX_PREPARED_NAMES = 300;

// A `*` that stands for columns: `select *`, `"t".*`, `returning *`, but not
// `count(*)`. A false match only means one text stays unnamed in transactions.
const ALL_COLUMNS = /(?:\bselect|\breturning|\bdistinct|\ball|[,.)])\s*\*/i;

/** Whether adding a column to a table would change what `sql` returns. */
export function returnsAllColumns(sql: string): boolean {
  return ALL_COLUMNS.test(sql);
}

export function preparedStatementsEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.DATABASE_PREPARED_STATEMENTS !== "false";
}

/** Which texts run under which name. */
export class StatementNames {
  readonly #now: () => number;
  /** Every name ever given; null once that text must stay unnamed. */
  readonly #names = new Map<string, string | null>();
  readonly #uses = new Map<string, number>();
  #windowStart: number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
    this.#windowStart = now();
  }

  /** The name to run `text` under this time, if any. */
  nameFor(text: string, inTransaction: boolean): string | undefined {
    // A failed statement ends a transaction, so it cannot be run again there:
    // a text whose result a migration can change is never named inside one.
    if (inTransaction && returnsAllColumns(text)) return undefined;

    const known = this.#names.get(text);
    if (known !== undefined) return known ?? undefined;
    if (this.#names.size >= MAX_PREPARED_NAMES) return undefined;

    const now = this.#now();
    if (
      now - this.#windowStart >= PREPARE_WINDOW_MS ||
      (this.#uses.size >= MAX_COUNTED_TEXTS && !this.#uses.has(text))
    ) {
      this.#uses.clear();
      this.#windowStart = now;
    }
    const uses = (this.#uses.get(text) ?? 0) + 1;
    if (uses < PREPARE_AFTER_USES) {
      this.#uses.set(text, uses);
      return undefined;
    }

    this.#uses.delete(text);
    const name = `veolms_${this.#names.size + 1}`;
    this.#names.set(text, name);
    return name;
  }

  /** Runs this named text without a name for the rest of the process. */
  retire(text: string): void {
    if (this.#names.has(text)) this.#names.set(text, null);
  }
}

// One for all pools of the process: a text is the same text on every pool.
const names = new StatementNames();

/**
 * Errors Postgres raises before running anything, about the prepared
 * statement itself: a migration changed the columns it returns, or the
 * connection no longer has it (a pooler in between).
 */
function isStaleStatement(error: unknown): boolean {
  const { code, message = "" } = error as { code?: string; message?: string };
  return (
    (code === "0A000" &&
      message === "cached plan must not change result type") ||
    (code === "26000" &&
      /^prepared statement ".*" does not exist$/.test(message))
  );
}

/**
 * Whether a statement sent now runs on its own. The status is what Postgres
 * last reported, so it only counts when nothing is queued or running: a
 * `begin` still on its way would not show yet. Unknown counts as "no".
 */
function runsAlone(client: pg.Client): boolean {
  const state = client as unknown as {
    getTransactionStatus?: () => string | null | undefined;
    readyForQuery?: boolean;
  };
  return state.readyForQuery === true && state.getTransactionStatus?.() === "I";
}

type Send = (...args: unknown[]) => Promise<QueryResult>;

/** A `pg.Client` that names often-run texts; give it to a Pool as `Client`. */
export class PreparedStatementClient extends pg.Client {
  // pg's overloads cannot be written again here; every shape is passed on.
  override query(...args: unknown[]): any {
    const send = (super.query as unknown as Send).bind(this);
    const [text, values, callback] = args;
    // Only `query(text, values)` awaited as a promise, which is what Kysely
    // sends. Cursors, config objects and callbacks go through untouched.
    if (
      typeof text !== "string" ||
      !Array.isArray(values) ||
      values.length === 0 ||
      typeof callback === "function"
    ) {
      return send(...args);
    }

    const alone = runsAlone(this);
    const name = names.nameFor(text, !alone);
    if (name === undefined) return send(...args);

    return send({ name, text, values }).catch((error: unknown) => {
      if (isStaleStatement(error)) {
        // Also inside a transaction, which is lost: its next try must work.
        names.retire(text);
        if (alone) return send(text, values);
      } else if (error instanceof TypeError) {
        // A value pg could not turn into text. pg then closes the statement
        // but still believes the connection has it.
        names.retire(text);
      }
      throw error;
    });
  }
}
