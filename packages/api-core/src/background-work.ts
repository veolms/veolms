import { sql, type RawBuilder } from "kysely";

/**
 * Extension points around background work: the loops that claim queued
 * rows (`FOR UPDATE SKIP LOCKED`) or scan whole tables on a timer, and the
 * handling of each row they found.
 *
 * Background work runs outside any HTTP request. A deployment that keeps
 * per-request state (for example a setting on each database connection,
 * see `onConnectionAcquired` in @veolms/database) uses these hooks to give
 * that work the state it needs. Such a deployment may keep several separate
 * sets of rows in one database; each is called a **scope** here.
 *
 * The rules for anything that reaches the database outside a request (a
 * timer, a LISTEN handler, a buffer written later):
 *
 * - a job runs once for each scope, with `runBackgroundScopes`: one scope's
 *   settings never decide for another's rows, one scope's failure never
 *   stops the next, and a scope that is closed is left out;
 * - what is gathered now and written later keeps the scope it was gathered
 *   in (`captureBackgroundScope`) and is written inside it;
 * - a timer or connection kept for the whole process is made outside every
 *   scope (`runDetached`), so it does not keep the one of the request that
 *   happened to need it first.
 *
 * Two older helpers remain for what is left: a **pass** (`runBackgroundPass`)
 * sees every scope at once, and is for work that changes no scope's rows (a
 * lock, a gauge); an **item** (`runBackgroundItem`) is the handling of one
 * row, named by its table and id so the hook can look up its scope.
 *
 * With no hooks set (the default), there is one scope, everything, and all
 * of these simply run the work.
 */

export interface BackgroundItem {
  /** The table the row was claimed from, e.g. "outbox_events". */
  table: string;
  id: string;
}

/**
 * Where a job's work waits, so only the scopes that have some are visited:
 * a table and a condition on its rows. The condition may be wider than what
 * the job really takes; it must never be narrower.
 */
export interface BackgroundQueue {
  table: string;
  due: RawBuilder<unknown>;
}

/** One scope's turn in a `runBackgroundScopes` round. */
export interface BackgroundTurn {
  /**
   * This scope's part of a limit meant for the whole round: an equal share,
   * at least 1, so a scope with a long queue cannot take every place.
   */
  share(limit: number): number;
}

/** The scope some work was started in, kept to finish the work in it. */
export interface BackgroundScope {
  /** The same for work of the same scope; "" when there is only one. */
  key: string;
  run<T>(work: () => T): T;
  /** Whether the scope may still be served (a stream left open, say). */
  isOpen(): Promise<boolean>;
}

export interface BackgroundWorkHooks {
  aroundPass?: <T>(job: string, run: () => Promise<T>) => Promise<T>;
  aroundItem?: <T>(
    job: string,
    item: BackgroundItem,
    run: () => Promise<T>,
  ) => Promise<T>;
  /**
   * Runs `run` once inside each open scope that has work in `queue` (every
   * open scope without one), with how many there are. A scope that fails
   * must not keep the others from running.
   */
  eachScope?: <T>(
    job: string,
    queue: BackgroundQueue | undefined,
    run: (scopes: number) => Promise<T>,
  ) => Promise<T[]>;
  captureScope?: () => BackgroundScope;
  detached?: <T>(work: () => T) => T;
  /** The SQL condition that a row (by its table's alias) is the scope's. */
  rowCondition?: (alias: string) => RawBuilder<unknown>;
}

let hooks: BackgroundWorkHooks = {};

/** Sets the hooks (replacing earlier ones); `{}` removes them. */
export function setBackgroundWorkHooks(next: BackgroundWorkHooks): void {
  hooks = next;
}

/** Runs one claim or scan of a background loop, through `aroundPass`. */
export async function runBackgroundPass<T>(
  job: string,
  run: () => Promise<T>,
): Promise<T> {
  const around = hooks.aroundPass;
  return around ? await around(job, run) : await run();
}

/** Runs the handling of one claimed row, through `aroundItem`. */
export async function runBackgroundItem<T>(
  job: string,
  item: BackgroundItem,
  run: () => Promise<T>,
): Promise<T> {
  const around = hooks.aroundItem;
  return around ? await around(job, item, run) : await run();
}

/** An equal part of `limit` for each of `scopes`, at least 1. */
function fairShare(limit: number, scopes: number): number {
  if (limit <= 0 || scopes <= 1) return limit;
  return Math.max(1, Math.floor(limit / scopes));
}

/**
 * Runs a background job once inside each scope, and returns what each
 * returned. Every timer and queue loop goes through this. Scopes that fail
 * are reported together, after the rest have run.
 */
export async function runBackgroundScopes<T>(
  job: string,
  run: (turn: BackgroundTurn) => Promise<T>,
  queue?: BackgroundQueue,
): Promise<T[]> {
  const turn = (scopes: number): BackgroundTurn => ({
    share: (limit) => fairShare(limit, scopes),
  });
  const each = hooks.eachScope;
  return each
    ? await each(job, queue, (scopes) => run(turn(scopes)))
    : [await run(turn(1))];
}

const ONLY_SCOPE: BackgroundScope = {
  key: "",
  run: (work) => work(),
  isOpen: async () => true,
};

/** The scope running now, to finish this work in it later. */
export function captureBackgroundScope(): BackgroundScope {
  return hooks.captureScope?.() ?? ONLY_SCOPE;
}

/** Runs `work` outside every scope: to make what the whole process keeps. */
export function runDetached<T>(work: () => T): T {
  return hooks.detached ? hooks.detached(work) : work();
}

/** Whether rows of several scopes may be in this database. */
export function hasBackgroundScopes(): boolean {
  return hooks.eachScope !== undefined;
}

/**
 * `and` this to a query that must never reach another scope's rows even if
 * it is one day run across them, such as who an email goes to. With several
 * scopes and none running, it matches nothing.
 */
export function scopeRowCondition(alias: string): RawBuilder<unknown> {
  return hooks.rowCondition?.(alias) ?? sql`true`;
}

/** Groups entries gathered for later by the scope each belongs to. */
export function groupByScope<T extends { scope: BackgroundScope }>(
  entries: Iterable<T>,
): { scope: BackgroundScope; entries: T[] }[] {
  const groups = new Map<string, { scope: BackgroundScope; entries: T[] }>();
  for (const entry of entries) {
    const group = groups.get(entry.scope.key);
    if (group) group.entries.push(entry);
    else {
      groups.set(entry.scope.key, { scope: entry.scope, entries: [entry] });
    }
  }
  return [...groups.values()];
}

/** How often an open stream's scope is looked at. */
const SCOPE_CHECK_MS = 30_000;

/**
 * Calls `onClosed` once the running scope is no longer open: for a stream
 * that would otherwise outlive it. Returns what stops the watch. Nothing
 * is watched when there is only one scope.
 */
export function watchScopeClosed(
  onClosed: () => void,
  everyMs: number = SCOPE_CHECK_MS,
): () => void {
  if (!hooks.captureScope) return () => {};
  const scope = captureBackgroundScope();
  const timer = setInterval(() => {
    void scope.isOpen().then(
      (open) => {
        if (!open) onClosed();
      },
      () => {
        // Cannot tell right now (the database is busy): asked again later.
      },
    );
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
