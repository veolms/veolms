import type {
  FastifyRateLimitStore,
  FastifyRateLimitStoreCtor,
} from "@fastify/rate-limit";
import type { QueryExecutorProvider } from "kysely";
import { sql } from "kysely";

/**
 * A @fastify/rate-limit store whose counts every API process shares.
 *
 * The plugin's default store counts in each process's memory. Production
 * runs several processes per server (pm2 cluster) on more than one server,
 * so a client spread over them got the limit once per process: a 60 a
 * minute limit let about 240 through. Here each count is one row of the
 * unlogged `rate_limit_counters` table, updated in a single statement.
 *
 * While the database does not answer (or takes longer than
 * DATABASE_TIMEOUT_MS), the process counts in its own memory instead, so a
 * database hiccup neither blocks sign-in nor lifts every limit.
 */

type IncrCallback = Parameters<FastifyRateLimitStore["incr"]>[1];

interface StoreOptions {
  /** Each route's options (`routeInfo` is the route), from the plugin. */
  routeInfo?: { method?: string | string[]; url?: string };
  max?: unknown;
  timeWindow?: unknown;
}

export interface SharedRateLimitStoreOptions {
  /** Any database: only raw SQL is used. */
  database: QueryExecutorProvider;
  /** Called at most once a minute while the database cannot be used. */
  onFallback?: (error: unknown) => void;
  /** How long to wait for the database before counting in memory. */
  timeoutMs?: number;
  /** How often expired rows are deleted. */
  cleanupIntervalMs?: number;
}

const DATABASE_TIMEOUT_MS = 500;
const CLEANUP_INTERVAL_MS = 5 * 60_000;
const MEMORY_KEYS = 5_000;

/**
 * What a route's counts are filed under: its method and address. HEAD (which
 * Fastify answers with the GET route) shares GET's count: with one of its
 * own it doubled every GET limit.
 */
export function rateLimitNamespace(options: StoreOptions | undefined): string {
  const route = options?.routeInfo;
  const method = Array.isArray(route?.method)
    ? route.method.join(",")
    : route?.method;
  if (method && route?.url) {
    return `${method === "HEAD" ? "GET" : method} ${route.url}`;
  }
  return "global";
}

/** Counts in this process's memory, per window (the plugin's own rule). */
export class MemoryCounter {
  private readonly counts = new Map<string, { hits: number; endsAt: number }>();

  incr(key: string, timeWindow: number, now = Date.now()) {
    let entry = this.counts.get(key);
    if (!entry || entry.endsAt <= now) {
      entry = { hits: 0, endsAt: now + timeWindow };
      this.counts.delete(key);
      if (this.counts.size >= MEMORY_KEYS) {
        const oldest = this.counts.keys().next().value;
        if (oldest !== undefined) this.counts.delete(oldest);
      }
      this.counts.set(key, entry);
    }
    entry.hits += 1;
    return { current: entry.hits, ttl: entry.endsAt - now };
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`rate-limit store took over ${ms} ms`)),
      ms,
    );
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Counts one more under `key`, for `timeWindow` milliseconds from the first,
 * in the table every API process shares. The store counts requests with it;
 * a service can count something else (a key no route has).
 */
export async function countInWindow(
  database: QueryExecutorProvider,
  key: string,
  timeWindow: number,
): Promise<{ current: number; ttl: number }> {
  const result = await sql<{ hits: number; ttl_ms: number }>`
    insert into rate_limit_counters as counter (key, hits, resets_at)
    values (${key}, 1, now() + make_interval(secs => ${timeWindow / 1000}))
    on conflict (key) do update set
      hits = case when counter.resets_at <= now() then 1
                  else counter.hits + 1 end,
      resets_at = case when counter.resets_at <= now()
                       then excluded.resets_at
                       else counter.resets_at end
    returning hits,
      ceil(extract(epoch from (resets_at - now())) * 1000)::float8 as ttl_ms
  `.execute(database);
  const row = result.rows[0];
  if (!row) throw new Error("rate-limit store returned no row");
  return { current: Number(row.hits), ttl: Math.max(0, Number(row.ttl_ms)) };
}

/**
 * The store class to hand to @fastify/rate-limit (`store:`). The plugin
 * makes one per route (`child`); all of them share the table, the memory
 * fallback and the cleanup timer.
 */
export function createSharedRateLimitStore({
  database,
  onFallback,
  timeoutMs = DATABASE_TIMEOUT_MS,
  cleanupIntervalMs = CLEANUP_INTERVAL_MS,
}: SharedRateLimitStoreOptions): FastifyRateLimitStoreCtor {
  const memory = new MemoryCounter();
  let lastFallbackReport = 0;
  let cleanupTimer: NodeJS.Timeout | null = null;

  function reportFallback(error: unknown) {
    const now = Date.now();
    if (now - lastFallbackReport < 60_000) return;
    lastFallbackReport = now;
    onFallback?.(error);
  }

  function startCleanup() {
    if (cleanupTimer) return;
    cleanupTimer = setInterval(() => {
      sql`delete from rate_limit_counters where resets_at < now()`
        .execute(database)
        .catch(() => {});
    }, cleanupIntervalMs);
    cleanupTimer.unref();
  }

  async function count(key: string, timeWindow: number) {
    const result = await withTimeout(
      countInWindow(database, key, timeWindow),
      timeoutMs,
    );
    startCleanup();
    return result;
  }

  return class SharedRateLimitStore implements FastifyRateLimitStore {
    private readonly namespace: string;

    constructor(options?: unknown) {
      this.namespace = rateLimitNamespace(options as StoreOptions | undefined);
    }

    incr(key: string, callback: IncrCallback, timeWindow: number) {
      const fullKey = `${this.namespace}|${key}`;
      count(fullKey, timeWindow).then(
        (result) => callback(null, result),
        (error: unknown) => {
          reportFallback(error);
          callback(null, memory.incr(fullKey, timeWindow));
        },
      );
    }

    child(options: unknown) {
      return new SharedRateLimitStore(options);
    }
  };
}
