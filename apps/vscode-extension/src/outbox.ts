import { randomUUID } from "node:crypto";
import {
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import {
  submitCodingResponseSchema,
  type AttemptEnvelope,
  type SubmitCodingResponse,
} from "@veolms/contracts";

import { ApiError, type Api } from "./api.ts";
import { writeAtomic } from "./lab-suite.ts";
import { readIfExists } from "./local-fs.ts";

const LOCK_STALE_MS = 60_000;
const BACKOFF_FIRST_MS = 30_000;
const BACKOFF_CAP_MS = 60 * 60_000;

interface Queued {
  labKey: string;
  site: string;
  assignmentId: string;
  envelope: AttemptEnvelope;
  tries: number;
  /** Not before this time (ms since 1970). */
  nextAt: number;
}

export interface OutboxDeps {
  root: string;
  api: Pick<Api, "post">;
  now(): number;
  log?(line: string): void;
  /** The server took the attempt (it may still be checking it). */
  onAnswer(
    labKey: string,
    attemptId: string,
    response: SubmitCodingResponse,
  ): void | Promise<void>;
  /** The server will never take this attempt: it is gone from the outbox. */
  onRefused(labKey: string, attemptId: string): void | Promise<void>;
}

export interface Outbox {
  add(
    labKey: string,
    site: string,
    assignmentId: string,
    attemptId: string,
    envelope: AttemptEnvelope,
  ): Promise<void>;
  /** Sends what is due, once, even with two windows open. Never throws for a failed send. */
  flush(): Promise<void>;
  pending(): Promise<number>;
  has(attemptId: string): Promise<boolean>;
}

/** Sealed attempts waiting to be sent: one file each, deleted once the server has answered. */
export function createOutbox(deps: OutboxDeps): Outbox {
  const dir = join(deps.root, "outbox");
  const lockFile = join(dir, ".lock");
  const fileOf = (attemptId: string) => join(dir, `${attemptId}.json`);
  const ids = async () =>
    (await readdir(dir).catch(() => []))
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -".json".length));

  const stamp = (owner: string) => `${owner}:${deps.now()}`;
  /** Who holds the lock and since when; `since` is NaN while the holder is still writing the stamp. */
  async function readLock() {
    const text = await readIfExists(lockFile);
    if (text === undefined) return undefined;
    const [owner = "", at = ""] = text.split(":");
    return { owner, since: at === "" ? NaN : Number(at) };
  }

  /**
   * Made with "wx": of two windows, one gets it. A lock not re-stamped for 60 s
   * is a crashed window's; it is taken by renaming it away, which only one taker wins.
   * shortcut: a taker that reads a stale stamp just as another taker finishes can move the new lock; the server answers a double send with 409.
   */
  async function lock(owner: string): Promise<boolean> {
    for (let again = 0; again < 3; again++) {
      try {
        const handle = await open(lockFile, "wx");
        await handle.writeFile(stamp(owner));
        await handle.close();
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const held = await readLock();
        if (!held) continue; // released a moment ago
        // An empty stamp is a holder in the middle of writing it: fresh, unless the file itself is old.
        const age = Number.isNaN(held.since)
          ? Date.now() -
            ((await stat(lockFile).catch(() => undefined))?.mtimeMs ??
              Date.now())
          : deps.now() - held.since;
        if (age <= LOCK_STALE_MS) return false;
        const aside = `${lockFile}.stale-${randomUUID()}`;
        if (
          await rename(lockFile, aside).then(
            () => true,
            () => false,
          )
        )
          await rm(aside, { force: true });
      }
    }
    return false;
  }

  /** Re-stamps the lock as a sign of life; false when it is no longer ours. */
  async function beat(owner: string): Promise<boolean> {
    if ((await readLock())?.owner !== owner) return false;
    await writeFile(lockFile, stamp(owner));
    return true;
  }

  /** A failing callback must not stop the pass; the envelope is already gone, so the failure is only logged. */
  async function tell(callback: () => void | Promise<void>): Promise<void> {
    try {
      await callback();
    } catch (error) {
      deps.log?.(`Could not record the server's answer: ${String(error)}`);
    }
  }

  async function send(id: string, signedOut: Set<string>): Promise<void> {
    const text = await readIfExists(fileOf(id));
    if (text === undefined) return;
    let item: Queued;
    try {
      item = JSON.parse(text) as Queued;
      if (!item.site || !item.assignmentId || !item.envelope) throw new Error();
    } catch {
      // Not ours to guess at: set aside, never lost.
      await rename(fileOf(id), join(dir, `${id}.broken`));
      return;
    }
    if (item.nextAt > deps.now() || signedOut.has(item.site)) return;
    let response: SubmitCodingResponse;
    try {
      response = await deps.api.post(
        item.site,
        `/coding-assignments/${encodeURIComponent(item.assignmentId)}/attempts`,
        submitCodingResponseSchema,
        { envelope: item.envelope },
      );
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      // 404: the lab is gone for good. 403 keeps retrying: access may come back.
      if (status === 400 || status === 404 || status === 409) {
        await rm(fileOf(id), { force: true });
        await tell(() => deps.onRefused(item.labKey, id));
      } else if (status === 401) {
        // The token is gone: asking again waits for a sign-in.
        signedOut.add(item.site);
      } else {
        // Offline, 429, 5xx, or any other answer: kept, tried again later.
        item.nextAt =
          deps.now() +
          Math.min(BACKOFF_CAP_MS, BACKOFF_FIRST_MS * 2 ** item.tries);
        item.tries += 1;
        await writeAtomic(fileOf(id), JSON.stringify(item));
      }
      return;
    }
    await rm(fileOf(id), { force: true });
    await tell(() => deps.onAnswer(item.labKey, id, response));
  }

  return {
    async add(labKey, site, assignmentId, attemptId, envelope) {
      await mkdir(dir, { recursive: true });
      const item: Queued = {
        labKey,
        site,
        assignmentId,
        envelope,
        tries: 0,
        nextAt: 0,
      };
      await writeAtomic(fileOf(attemptId), JSON.stringify(item));
    },
    async flush() {
      await mkdir(dir, { recursive: true });
      const owner = randomUUID();
      if (!(await lock(owner))) return;
      try {
        const signedOut = new Set<string>();
        for (const id of await ids()) {
          if (!(await beat(owner))) return; // the lock was taken over: stop sending
          await send(id, signedOut);
        }
      } finally {
        if ((await readLock())?.owner === owner)
          await rm(lockFile, { force: true });
      }
    },
    async pending() {
      return (await ids()).length;
    },
    async has(attemptId) {
      return (await ids()).includes(attemptId);
    },
  };
}
