import {
  captureBackgroundScope,
  groupByScope,
  runDetached,
  type BackgroundScope,
} from "@veolms/api-core";
import { withPrimary } from "@veolms/database";
import type { FastifyInstance } from "fastify";

/**
 * Writes many small things to the database together. What arrives while a
 * batch is being gathered or saved goes into one write, so a burst of events
 * (an email just opened by thousands) is a few statements, not one each.
 *
 * `save` is for what someone else will send again if we fail (a webhook): it
 * settles with the batch, so "OK" is only answered for what is stored. `add`
 * is for what nobody sends again (a tap): it is kept and tried until it is
 * saved, and `stop` saves the rest before the server closes.
 */
export interface BatchWriter<T> {
  add(entry: T): void;
  save(entry: T): Promise<void>;
  /** Saves what is waiting now, for a reader that must see it. */
  flush(): Promise<void>;
  stop(): Promise<void>;
}

export interface BatchWriterOptions<T> {
  /** What is written, for the log. */
  name: string;
  /** Saves a batch in one go, or throws having saved nothing. */
  write: (entries: T[]) => Promise<void>;
  logger: { warn(details: object, message: string): void };
  /** How long `add` waits for company. */
  addDelayMs?: number;
  /** The same for `save`, whose caller is waiting. */
  saveDelayMs?: number;
  maxBatch?: number;
  /** Entries of `add` kept while the database is away; more are dropped. */
  maxWaiting?: number;
}

const shared = new WeakMap<object, Map<string, BatchWriter<never>>>();

/**
 * The one writer of a kind for an app, however many routes use it. It is
 * emptied as the app closes, before the database is.
 */
export function sharedBatchWriter<T>(
  app: Pick<FastifyInstance, "addHook" | "log">,
  database: object,
  options: BatchWriterOptions<T>,
): BatchWriter<T> {
  const writers = shared.get(database) ?? new Map<string, BatchWriter<never>>();
  shared.set(database, writers);
  const existing = writers.get(options.name);
  if (existing) return existing as unknown as BatchWriter<T>;
  const writer = createBatchWriter(options);
  writers.set(options.name, writer as unknown as BatchWriter<never>);
  app.addHook("onClose", async () => {
    writers.delete(options.name);
    await writer.stop();
  });
  return writer;
}

interface Entry<T> {
  value: T;
  scope: BackgroundScope;
  /** Set by `save`. */
  settle?: { resolve: () => void; reject: (error: unknown) => void };
}

const MAX_RETRY_MS = 30_000;

/** The entries themselves are at fault, so trying again cannot help. */
function isDataError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^2[23]/u.test(code);
}

export function createBatchWriter<T>({
  name,
  write,
  logger,
  addDelayMs = 1_000,
  saveDelayMs = 20,
  maxBatch = 500,
  maxWaiting = 50_000,
}: BatchWriterOptions<T>): BatchWriter<T> {
  let waiting: Entry<T>[] = [];
  let timer: NodeJS.Timeout | null = null;
  let due = Number.POSITIVE_INFINITY;
  let running: Promise<void> | null = null;
  let failures = 0;
  let dropped = 0;

  function schedule(delay: number) {
    const at = Date.now() + delay;
    if (at >= due) return;
    if (timer) clearTimeout(timer);
    due = at;
    // Outside the request that asked: its scope and its read-only database
    // must not decide where everyone's entries go.
    timer = runDetached(() =>
      withPrimary(() => setTimeout(() => void run(), delay)),
    );
    timer.unref();
  }

  async function writeEntries(entries: Entry<T>[]): Promise<void> {
    try {
      await entries[0]!.scope.run(() =>
        withPrimary(() => write(entries.map((entry) => entry.value))),
      );
      for (const entry of entries) entry.settle?.resolve();
    } catch (error) {
      if (isDataError(error)) {
        if (entries.length > 1) {
          // One bad entry must not lose the others: each half on its own.
          const middle = Math.ceil(entries.length / 2);
          await writeEntries(entries.slice(0, middle));
          await writeEntries(entries.slice(middle));
          return;
        }
        logger.warn({ err: error, batch: name }, "An entry can't be saved");
        entries[0]!.settle?.reject(error);
        return;
      }
      failures += 1;
      logger.warn(
        { err: error, batch: name, entries: entries.length },
        "A batch was not saved; what can't be sent again is kept",
      );
      const kept = entries.filter((entry) => !entry.settle);
      waiting = [...kept, ...waiting];
      for (const entry of entries) entry.settle?.reject(error);
    }
  }

  async function run(): Promise<void> {
    if (timer) clearTimeout(timer);
    timer = null;
    due = Number.POSITIVE_INFINITY;
    if (running) return await running;
    running = (async () => {
      const failedBefore = failures;
      while (waiting.length && failures === failedBefore) {
        const batch = waiting.slice(0, maxBatch);
        waiting = waiting.slice(maxBatch);
        for (const group of groupByScope(batch)) {
          await writeEntries(group.entries);
        }
      }
      if (failures === failedBefore) failures = 0;
    })().finally(() => {
      running = null;
      if (!waiting.length) return;
      schedule(
        failures
          ? Math.min(addDelayMs * 2 ** Math.min(failures, 10), MAX_RETRY_MS)
          : saveDelayMs,
      );
    });
    await running;
  }

  return {
    add(value) {
      if (waiting.length >= maxWaiting) {
        dropped += 1;
        if (dropped % 1_000 === 1) {
          logger.warn({ batch: name, dropped }, "Too much waiting; dropped");
        }
        return;
      }
      waiting.push({ value, scope: captureBackgroundScope() });
      schedule(waiting.length >= maxBatch ? 0 : addDelayMs);
    },
    save(value) {
      return new Promise<void>((resolve, reject) => {
        waiting.push({
          value,
          scope: captureBackgroundScope(),
          settle: { resolve, reject },
        });
        schedule(saveDelayMs);
        // Its caller is waiting, so the process does too.
        timer?.ref();
      });
    },
    async flush() {
      // What a batch under way does not hold needs a second one.
      if (running) await running;
      if (waiting.length) await run();
    },
    async stop() {
      if (running) await running;
      if (waiting.length) await run();
      if (timer) clearTimeout(timer);
      if (waiting.length) {
        logger.warn(
          { batch: name, lost: waiting.length },
          "Closed with entries not saved",
        );
      }
    },
  };
}
