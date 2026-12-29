import { randomUUID } from "node:crypto";
import {
  mkdir,
  link,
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
/** The API's error code for an assignment it does not know (CodingErrors.assignmentNotFound). */
const LAB_NOT_FOUND = "CODING_ASSIGNMENT_NOT_FOUND";

interface Queued {
  labKey: string;
  site: string;
  assignmentId: string;
  envelope: AttemptEnvelope;
  /** The account that made it (`accountOf`): only that account's token may send it. Missing: never sent. */
  author?: string;
  /** What the server said, kept until the local record has it. */
  outcome?: Outcome;
  tries: number;
  /** Not before this time (ms since 1970). */
  nextAt: number;
}

type Outcome =
  { answer: SubmitCodingResponse } | { refused: true; code?: string };

export interface OutboxDeps {
  root: string;
  api: Pick<Api, "post" | "account">;
  now(): number;
  log?(line: string): void;
  /**
   * The server took the attempt (it may still be checking it). `author` is the
   * account that made it: the record is written for them, whoever is signed in now.
   * Returns `false` when there was no local record to write it into: the outcome is kept.
   */
  onAnswer(
    labKey: string,
    attemptId: string,
    response: SubmitCodingResponse,
    author: string,
  ): boolean | void | Promise<boolean | void>;
  /** The server will never take this attempt: it is gone from the outbox. `false`: no record took it. */
  onRefused(
    labKey: string,
    attemptId: string,
    author: string,
    /** The site's own code for why, when it gave one. */
    code?: string,
  ): boolean | void | Promise<boolean | void>;
}

export interface Outbox {
  add(
    labKey: string,
    site: string,
    assignmentId: string,
    attemptId: string,
    envelope: AttemptEnvelope,
    /** Who made it; default: the account signed in to `site` now. */
    author?: string,
  ): Promise<void>;
  /** Sends what is due, once, even with two windows open. Never throws for a failed send. */
  flush(): Promise<void>;
  pending(): Promise<number>;
  has(attemptId: string): Promise<boolean>;
}

/** A queue file that cannot be read and was touched this recently is another window's, still being written. */
const WRITING_MS = 30_000;

/**
 * Makes `file` with `text` unless it is there already: the copy that is queued first stays,
 * with its retry state and any server outcome kept in it, whichever window comes second.
 * The text is written whole to a temp name first, so nobody ever reads half of it, then
 * linked to the final name, which fails if the name is taken.
 * Where linking fails (FAT and exFAT answer EISDIR, some shares EPERM or ENOTSUP) any error
 * but EEXIST takes `exclusive`.
 */
async function createOnly(file: string, text: string): Promise<void> {
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, text, "utf8");
    try {
      await link(temp, file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return; // already queued
      await exclusive(file, text);
    }
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

/** Whether a queue file that is there may be replaced: only the half of a file a crashed window left behind. */
async function crashedHalf(file: string): Promise<boolean> {
  const text = await readIfExists(file);
  if (text === undefined) return true; // gone since we looked: make it
  try {
    JSON.parse(text);
    return false; // whole: already queued
  } catch {
    const touched = (await stat(file).catch(() => undefined))?.mtimeMs;
    return touched === undefined || Date.now() - touched > WRITING_MS;
  }
}

/**
 * Without hard links: the final name itself is made with "wx" and written in one go, so
 * nothing can ever replace a queue file that is there, and there is no claim to expire.
 * A crash can leave half a file; it is set aside as `.broken` here (or by the flush) once it is
 * old, and the attempt, still waiting in the history, is queued again. A write that fails
 * removes only the file this call made.
 */
async function exclusive(file: string, text: string): Promise<void> {
  const data = Buffer.from(text, "utf8");
  for (let again = 0; again < 3; again++) {
    let handle;
    try {
      handle = await open(file, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (!(await crashedHalf(file))) return; // whole, or being written now: queued
      await rename(file, file.replace(/\.json$/, ".broken")).catch(() => {});
      continue;
    }
    try {
      const { bytesWritten } = await handle.write(data);
      if (bytesWritten !== data.length)
        throw new Error("The queue file was not written whole.");
    } catch (error) {
      await handle.close().catch(() => {});
      await rm(file, { force: true });
      throw error;
    }
    await handle.close();
    return;
  }
  throw new Error("Could not make the queue file.");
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
        const mine = stamp(owner);
        try {
          await handle.writeFile(mine);
          await handle.close();
          return true;
        } catch (error) {
          // A lock with no stamp would block every window for a minute: give it back.
          await handle.close().catch(() => {});
          // Ours if it holds nothing or only the start of our own stamp (a short write).
          const text = await readIfExists(lockFile);
          if (text !== undefined && mine.startsWith(text))
            await rm(lockFile, { force: true });
          throw error;
        }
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

  /**
   * The server's word is written into the envelope first and the envelope goes only
   * once the local record has it; if that fails it stays, and the next pass tells
   * again without sending. A failure never stops the pass.
   */
  async function settle(id: string, item: Queued, outcome: Outcome) {
    if (!item.outcome) {
      item.outcome = outcome;
      // Not saved: the local record is tried anyway, and the envelope stays if that fails too.
      await writeAtomic(fileOf(id), JSON.stringify(item)).catch(() => {});
    }
    try {
      const author = item.author!; // send() never settles an authorless envelope
      const recorded =
        "answer" in outcome
          ? await deps.onAnswer(item.labKey, id, outcome.answer, author)
          : await deps.onRefused(item.labKey, id, author, outcome.code);
      // No local record yet (or any more): the outcome stays, and is told again without another send.
      if (recorded !== false) await rm(fileOf(id), { force: true });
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
      // A file another window is still writing (no hard links there) is left for the next flush.
      const touched = (await stat(fileOf(id)).catch(() => undefined))?.mtimeMs;
      if (touched === undefined || Date.now() - touched <= WRITING_MS) return;
      // Not ours to guess at: set aside, never lost.
      await rename(fileOf(id), join(dir, `${id}.broken`));
      return;
    }
    // From before envelopes named their author (a developer build): no token is known to be its own, so it is left alone.
    if (!item.author) return;
    if (item.outcome) {
      // Told only while its author is signed in; under another account it is kept for them.
      if ((await deps.api.account(item.site)) !== item.author) return;
      return settle(id, item, item.outcome);
    }
    const waitKey = `${item.site}\n${item.author ?? ""}`;
    if (item.nextAt > deps.now() || signedOut.has(waitKey)) return;
    let response: SubmitCodingResponse;
    try {
      response = await deps.api.post(
        item.site,
        `/coding-assignments/${encodeURIComponent(item.assignmentId)}/attempts`,
        submitCodingResponseSchema,
        { envelope: item.envelope },
        item.author,
      );
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      // 404 with the API's own lab-not-found code: the lab is gone for good. Any other 404 (a server
      // without this route, a rollback) and 403 keep retrying: the route or access may come back.
      const labGone =
        status === 404 &&
        error instanceof ApiError &&
        error.code === LAB_NOT_FOUND;
      if (status === 400 || labGone || status === 409) {
        await settle(id, item, {
          refused: true,
          code: (error as ApiError).code,
        });
      } else if (status === 401) {
        // The token is gone, or it is another account's: the attempt waits, untouched, for its author to sign in.
        signedOut.add(waitKey);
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
    await settle(id, item, { answer: response });
  }

  /** One pass at a time in this window: a try queued while another is being sent goes right after it. */
  let passes: Promise<void> = Promise.resolve();
  async function pass(): Promise<void> {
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
  }

  return {
    async add(labKey, site, assignmentId, attemptId, envelope, author) {
      const by = author ?? (await deps.api.account(site));
      if (!by) throw new Error(`Not signed in to ${site}.`);
      await mkdir(dir, { recursive: true });
      const item: Queued = {
        labKey,
        site,
        assignmentId,
        envelope,
        author: by,
        tries: 0,
        nextAt: 0,
      };
      await createOnly(fileOf(attemptId), JSON.stringify(item));
    },
    flush() {
      const mine = passes.then(pass);
      passes = mine.catch(() => {});
      return mine;
    },
    async pending() {
      return (await ids()).length;
    },
    async has(attemptId) {
      return (await ids()).includes(attemptId);
    },
  };
}
