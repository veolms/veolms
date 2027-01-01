import type { Database } from "@veolms/database";
import { sql, type Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import { AiProviderError } from "./providers/provider.ts";

/** A person is waiting: a call that takes longer than this has failed. */
const DEADLINE_MS = 8_000;
/** Failures in a row, over all servers, after which nobody calls. */
const FAILURES_TO_PAUSE = 5;
const PAUSE_MS = 60_000;
/** The first call after a pause goes alone; others wait for how it went. */
const PROBE_MS = DEADLINE_MS + 2_000;

/** With less time than this left, a second try would not finish. */
const WORTH_A_TRY_MS = 1_000;

/** Another try may work: not a wrong key or a request it cannot read. */
const TEMPORARY = new Set(["network", "overloaded", "rate_limited", "unknown"]);

const isTemporary = (error: unknown) =>
  !(error instanceof AppError) &&
  (!(error instanceof AiProviderError) || TEMPORARY.has(error.code));

async function assertNotPaused(database: Kysely<Database>, provider: string) {
  const health = await database
    .selectFrom("ai_provider_health")
    .select(["failures", "paused_until"])
    .where("provider", "=", provider)
    .executeTakeFirst();
  if (!health?.paused_until) return;
  // The pause is over: this call finds out, if no other one does already.
  const probe = await database
    .updateTable("ai_provider_health")
    .set({
      paused_until: sql<Date>`clock_timestamp() + ${PROBE_MS} * interval '1 millisecond'`,
    })
    .where("provider", "=", provider)
    .where("paused_until", "<=", sql<Date>`clock_timestamp()`)
    .returning("provider")
    .executeTakeFirst();
  if (!probe) {
    throw new AppError(
      503,
      "AI_PAUSED",
      "The AI is not answering right now. Try again in a minute.",
    );
  }
}

async function noteFailure(database: Kysely<Database>, provider: string) {
  const pause = sql<Date>`clock_timestamp() + ${PAUSE_MS} * interval '1 millisecond'`;
  await database
    .insertInto("ai_provider_health")
    .values({ provider, failures: 1 })
    .onConflict((conflict) =>
      conflict.column("provider").doUpdateSet({
        failures: sql<number>`ai_provider_health.failures + 1`,
        paused_until: sql<Date | null>`case
          when ai_provider_health.failures + 1 >= ${FAILURES_TO_PAUSE}
          then ${pause} end`,
        updated_at: sql<Date>`clock_timestamp()`,
      }),
    )
    .execute();
}

const noteSuccess = async (database: Kysely<Database>, provider: string) =>
  await database
    .updateTable("ai_provider_health")
    .set({
      failures: 0,
      paused_until: null,
      updated_at: sql<Date>`clock_timestamp()`,
    })
    .where("provider", "=", provider)
    .where("failures", ">", 0)
    .execute();

/** `run`, given up on when it takes too long, whether or not it notices. */
async function inTime<T>(
  run: (signal: AbortSignal) => Promise<T>,
  deadlineMs: number,
  outer?: AbortSignal,
): Promise<T> {
  const deadline = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new AiProviderError("network", "The AI took too long."));
      deadline.abort();
    }, deadlineMs);
  });
  try {
    return await Promise.race([
      run(outer ? AbortSignal.any([outer, deadline.signal]) : deadline.signal),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One AI call somebody waits for: stopped after eight seconds, tried once
 * more when it failed for a moment, and not made at all for a minute after
 * five failures in a row.
 */
export async function guarded<T>(
  options: {
    database: Kysely<Database>;
    provider: string;
    signal?: AbortSignal | undefined;
    deadlineMs?: number | undefined;
    /** For both tries together, when somebody waits less than that. */
    totalMs?: number | undefined;
    /** Checked before the second call too (the person's limit, the budget). */
    admit: () => Promise<void>;
    /** Writes a call that was answered in time to the ledger, once. */
    done: (result: T, started: number) => Promise<void>;
    /** Writes a failed call to the ledger; what the caller is told of it. */
    failed: (error: unknown, started: number) => Promise<Error>;
  },
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const { database, provider, signal } = options;
  const until = Date.now() + (options.totalMs ?? Infinity);
  for (let attempt = 1; ; attempt += 1) {
    await options.admit();
    await assertNotPaused(database, provider);
    const started = Date.now();
    try {
      const result = await inTime(
        run,
        Math.min(options.deadlineMs ?? DEADLINE_MS, until - Date.now()),
        signal,
      );
      await options.done(result, started);
      await noteSuccess(database, provider);
      return result;
    } catch (error) {
      const told = await options.failed(error, started);
      if (signal?.aborted || !isTemporary(error)) throw told;
      await noteFailure(database, provider);
      if (attempt === 2 || until - Date.now() < WORTH_A_TRY_MS) throw told;
      await new Promise((resolve) =>
        setTimeout(resolve, 150 + Math.random() * 200),
      );
    }
  }
}
