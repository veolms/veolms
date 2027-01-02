import { randomUUID } from "node:crypto";
import os from "node:os";

import { sql, type Kysely } from "kysely";
import pg from "pg";

import {
  applyCacheInvalidation,
  cacheBroadcastsSettled,
  clearAllCaches,
  setCacheBroadcaster,
  setCachesHearOthers,
} from "./registry.ts";

/**
 * Tells every API process when cached data changes, over Postgres
 * LISTEN/NOTIFY: each process keeps one connection listening on
 * `CACHE_INVALIDATION_CHANNEL`, and `invalidateCache` publishes the tags it
 * cleared locally through the ordinary pool. Any number of processes, on
 * any number of hosts sharing the database, stay in step within
 * milliseconds; entry TTLs remain the bound if a message is lost.
 *
 * A process that loses its listening connection may miss messages, so each
 * time it (re)connects it clears all of its caches, and until then its
 * caches serve nothing older than `UNSYNCED_TTL_MS`.
 *
 * Needs a direct connection (or a session-mode pooler): LISTEN does not
 * work through a transaction-mode pooler. Past a few dozen processes, the
 * same interface can be carried by Redis pub/sub instead; the caches do not
 * change.
 */
export const CACHE_INVALIDATION_CHANNEL = "veolms_cache";

/** NOTIFY payloads are limited to 8000 bytes; tags are split below this. */
const MAX_PAYLOAD_BYTES = 7_500;
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const CONNECT_TIMEOUT_MS = 10_000;
/**
 * A dead TCP connection can look open for many minutes, silently bringing no
 * messages: so the listening connection is asked regularly and must answer.
 */
const HEARTBEAT_MS = 10_000;
const HEARTBEAT_TIMEOUT_MS = 5_000;
/**
 * Pauses before publishing again after a failure, the last one repeated:
 * until it arrives, other processes keep what changed (a signed-out session)
 * for its whole TTL.
 */
const PUBLISH_RETRY_MS = [1_000, 5_000, 15_000];
/** The longest a sign-in is kept: after it, there is nothing left to tell. */
const PUBLISH_GIVE_UP_MS = 5 * 60_000;
/** For the last attempt while stopping. */
const STOP_PUBLISH_LIMIT_MS = 2_000;
const PUBLISH_FAILED = "Could not tell other processes to clear their caches";

interface InvalidationMessage {
  /** Format version. */
  v: 1;
  /** The process that sent it, which ignores its own messages. */
  o: string;
  t: string[];
}

/** One NOTIFY payload per chunk of tags that fits the limit. */
export function encodeInvalidation(
  origin: string,
  tags: readonly string[],
): string[] {
  const payloads: string[] = [];
  let chunk: string[] = [];
  const encode = (chunkTags: string[]) =>
    JSON.stringify({ v: 1, o: origin, t: chunkTags } as InvalidationMessage);
  for (const tag of tags) {
    if (Buffer.byteLength(encode([...chunk, tag])) > MAX_PAYLOAD_BYTES) {
      if (chunk.length > 0) payloads.push(encode(chunk));
      chunk = [];
    }
    chunk.push(tag);
  }
  if (chunk.length > 0) payloads.push(encode(chunk));
  return payloads;
}

export function decodeInvalidation(
  payload: string | undefined,
): InvalidationMessage | null {
  if (!payload) return null;
  try {
    const message = JSON.parse(payload) as Partial<InvalidationMessage>;
    if (
      message.v === 1 &&
      typeof message.o === "string" &&
      Array.isArray(message.t) &&
      message.t.every((tag) => typeof tag === "string")
    ) {
      return message as InvalidationMessage;
    }
  } catch {
    // Not ours, or corrupted: ignored.
  }
  return null;
}

/**
 * Tells every listening API process to clear `tags`, from a process that
 * does not run the bus itself (the CLI, a one-shot job). Inside an API
 * process use `invalidateCache`, which also clears the local caches.
 */
export async function publishCacheInvalidation<DB>(
  database: Kysely<DB>,
  tags: readonly string[],
  origin = `${os.hostname()}:${process.pid}:publisher`,
): Promise<void> {
  for (const payload of encodeInvalidation(origin, tags)) {
    await sql`select pg_notify(${CACHE_INVALIDATION_CHANNEL}, ${payload})`.execute(
      database,
    );
  }
}

interface BusLogger {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
  error(object: object, message: string): void;
}

export interface CacheBus {
  /** Whether the listening connection is up. */
  isListening(): boolean;
  stop(): Promise<void>;
}

export interface StartCacheBusOptions<DB> {
  /** A direct connection string; the bus opens its own connection. */
  connectionString: string;
  /** The process's pool, which publishes. */
  database: Kysely<DB>;
  logger: BusLogger;
}

/**
 * Listens for other processes' invalidations and publishes this process's.
 * Never throws: while the database cannot be reached it retries with
 * backoff, and the caches keep nothing longer than `UNSYNCED_TTL_MS`.
 */
export function startCacheBus<DB>({
  connectionString,
  database,
  logger,
}: StartCacheBusOptions<DB>): CacheBus {
  const origin = `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  let client: pg.Client | null = null;
  let listening = false;
  let stopped = false;
  let retryTimer: NodeJS.Timeout | undefined;
  let retryDelay = RECONNECT_MIN_MS;
  let heartbeatTimer: NodeJS.Timeout | undefined;
  /** Tags not published yet, each with when it last changed. */
  const waiting = new Map<string, { since: number }>();
  let republishTimer: NodeJS.Timeout | undefined;
  let republishing = false;
  let attempts = 0;
  let lastError: unknown;
  let closed = false;

  function giveUp(tags: readonly string[]): void {
    logger.error({ err: lastError, tags }, PUBLISH_FAILED);
    for (const tag of tags) waiting.delete(tag);
  }

  /**
   * The first attempt. A write's answer waits briefly for it (see
   * `waitForCacheBroadcasts`), never for the ones after a failure.
   */
  async function publish(tags: readonly string[]): Promise<void> {
    const since = performance.now();
    try {
      await publishCacheInvalidation(database, tags, origin);
    } catch (error) {
      lastError = error;
      if (closed) return giveUp(tags);
      if (waiting.size === 0) {
        logger.warn({ err: error, tags }, `${PUBLISH_FAILED}; trying again`);
      }
      for (const tag of tags) waiting.set(tag, { since });
      scheduleRepublish();
    }
  }

  function scheduleRepublish(): void {
    if (stopped || republishing || republishTimer) return;
    if (waiting.size === 0) {
      attempts = 0;
      return;
    }
    const last = PUBLISH_RETRY_MS.length - 1;
    republishTimer = setTimeout(() => {
      republishTimer = undefined;
      attempts += 1;
      republishing = true;
      void republish().then(() => {
        republishing = false;
        scheduleRepublish();
      });
    }, PUBLISH_RETRY_MS[Math.min(attempts, last)]);
    republishTimer.unref();
  }

  /** Everything waiting, as one publish. Never throws. */
  async function republish(): Promise<void> {
    const tooOld = performance.now() - PUBLISH_GIVE_UP_MS;
    const expired = [...waiting].filter(([, { since }]) => since <= tooOld);
    if (expired.length > 0) giveUp(expired.map(([tag]) => tag));
    const batch = [...waiting];
    if (batch.length === 0) return;
    try {
      await publishCacheInvalidation(
        database,
        batch.map(([tag]) => tag),
        origin,
      );
      // A tag that failed again meanwhile changed later: it stays.
      for (const [tag, entry] of batch) {
        if (waiting.get(tag) === entry) waiting.delete(tag);
      }
    } catch (error) {
      lastError = error;
    }
  }

  /** One last, short attempt; what still does not get out is logged. */
  async function publishBeforeStopping(): Promise<void> {
    let limit: NodeJS.Timeout | undefined;
    await Promise.race([
      cacheBroadcastsSettled(STOP_PUBLISH_LIMIT_MS).then(republish),
      new Promise<void>((resolve) => {
        limit = setTimeout(resolve, STOP_PUBLISH_LIMIT_MS);
      }),
    ]);
    clearTimeout(limit);
    closed = true;
    if (waiting.size > 0) giveUp([...waiting.keys()]);
  }

  setCacheBroadcaster(publish);

  /** The next check is set only once this one is answered. */
  function scheduleHeartbeat(connection: pg.Client): void {
    heartbeatTimer = setTimeout(() => void heartbeat(connection), HEARTBEAT_MS);
    heartbeatTimer.unref();
  }

  async function heartbeat(connection: pg.Client): Promise<void> {
    let limit: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        connection.query("select 1"),
        new Promise<never>((_resolve, reject) => {
          limit = setTimeout(
            () => reject(new Error("The cache bus connection did not answer")),
            HEARTBEAT_TIMEOUT_MS,
          );
          limit.unref();
        }),
      ]);
    } catch (error) {
      if (client === connection) onConnectionLost(error);
      return;
    } finally {
      clearTimeout(limit);
    }
    if (client === connection) scheduleHeartbeat(connection);
  }

  function scheduleReconnect(): void {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void connect();
    }, retryDelay);
    retryTimer.unref();
    retryDelay = Math.min(retryDelay * 2, RECONNECT_MAX_MS);
  }

  function onConnectionLost(error?: unknown): void {
    if (stopped) return;
    if (listening) {
      logger.warn({ err: error }, "Cache bus connection lost; reconnecting");
    }
    listening = false;
    setCachesHearOthers(false);
    clearTimeout(heartbeatTimer);
    const lost = client;
    client = null;
    lost?.removeAllListeners();
    // Keep a late error from the dead connection from being unhandled.
    lost?.on("error", () => {});
    void lost?.end().catch(() => {});
    scheduleReconnect();
  }

  async function connect(): Promise<void> {
    const next = new pg.Client({
      connectionString,
      application_name: "veolms-cache-bus",
      keepAlive: true,
      // Without a limit, one connection attempt that never answers would end
      // the reconnecting for good.
      connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
      query_timeout: CONNECT_TIMEOUT_MS,
    });
    next.on("error", (error) => onConnectionLost(error));
    next.on("end", () => onConnectionLost());
    next.on("notification", (notification) => {
      if (notification.channel !== CACHE_INVALIDATION_CHANNEL) return;
      const message = decodeInvalidation(notification.payload);
      if (message && message.o !== origin) applyCacheInvalidation(message.t);
    });
    client = next;
    try {
      await next.connect();
      await next.query(`LISTEN ${CACHE_INVALIDATION_CHANNEL}`);
    } catch (error) {
      logger.warn({ err: error }, "Cache bus could not connect; retrying");
      if (client === next) onConnectionLost();
      return;
    }
    if (stopped) {
      await next.end().catch(() => {});
      return;
    }
    // Lost while LISTEN was answering: a reconnect is already scheduled.
    if (client !== next) return;
    // Messages sent while not listening were missed.
    clearAllCaches();
    listening = true;
    setCachesHearOthers(true);
    scheduleHeartbeat(next);
    retryDelay = RECONNECT_MIN_MS;
    logger.info({ channel: CACHE_INVALIDATION_CHANNEL }, "Cache bus listening");
  }

  void connect();

  return {
    isListening: () => listening,
    async stop() {
      stopped = true;
      listening = false;
      setCachesHearOthers(false);
      clearTimeout(retryTimer);
      clearTimeout(heartbeatTimer);
      setCacheBroadcaster(null);
      clearTimeout(republishTimer);
      await publishBeforeStopping();
      const current = client;
      client = null;
      current?.removeAllListeners();
      current?.on("error", () => {});
      await current?.end().catch(() => {});
    },
  };
}
