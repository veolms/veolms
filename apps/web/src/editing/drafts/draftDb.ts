import type { KeptRecord } from "./types";

const DB_NAME = "veolms-editor-drafts";
const DB_VERSION = 1;
const STORE = "fields";
const BY_PAGE = "byPage";

let opening: Promise<IDBDatabase | null> | null = null;

/**
 * Where IndexedDB does not exist at all, nothing can ever be kept: writes
 * answer false, and trying them again is pointless.
 */
export const storageUnavailable = () => typeof indexedDB === "undefined";

function tryOpen(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let gaveUp = false;
    const giveUp = () => {
      gaveUp = true;
      resolve(null);
    };
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, {
          keyPath: "key",
        });
        store.createIndex(BY_PAGE, ["userId", "courseId", "lessonId"]);
      };
      request.onsuccess = () => {
        const db = request.result;
        if (gaveUp) {
          // Opened after a blocked try the callers no longer wait for.
          db.close();
          return;
        }
        // Another tab upgrading later must not wait on this one; a
        // connection the browser closed is not used again.
        const forget = () => {
          db.close();
          opening = null;
        };
        db.onversionchange = forget;
        db.onclose = forget;
        resolve(db);
      };
      request.onerror = giveUp;
      request.onblocked = giveUp;
    } catch {
      giveUp();
    }
  });
}

/** The database, or null where IndexedDB cannot be used (never throws). */
function openDb(): Promise<IDBDatabase | null> {
  if (storageUnavailable()) return Promise.resolve(null);
  if (!opening) {
    const attempt: Promise<IDBDatabase | null> = tryOpen().then((db) => {
      // A failed open is not remembered: the next read or write tries again.
      if (!db && opening === attempt) opening = null;
      return db;
    });
    opening = attempt;
  }
  return opening;
}

/** Whether the transaction went through. */
function done(transaction: IDBTransaction): Promise<boolean> {
  return new Promise((resolve) => {
    transaction.oncomplete = () => resolve(true);
    transaction.onerror = () => resolve(false);
    transaction.onabort = () => resolve(false);
  });
}

function writeTransaction(db: IDBDatabase, strict: boolean): IDBTransaction {
  // `durability` is a hint: "strict" asks for the write to be on the disk
  // before it completes. Browsers without it ignore the option.
  return db.transaction(STORE, "readwrite", {
    durability: strict ? "strict" : "relaxed",
  });
}

/**
 * Every record for a page: one lesson's (`lessonId`), or, with `null`, every
 * record of the course (its own and all its lessons'). `null` when the
 * storage could not be read: that is not an empty page, and is tried again.
 */
export async function listForPage(
  userId: string,
  courseId: string,
  lessonId: string | null,
): Promise<KeptRecord[] | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const transaction = db.transaction(STORE, "readonly");
    const index = transaction.objectStore(STORE).index(BY_PAGE);
    const range =
      lessonId === null
        ? IDBKeyRange.bound([userId, courseId], [userId, courseId, []])
        : IDBKeyRange.only([userId, courseId, lessonId]);
    const request = index.getAll(range);
    return await new Promise((resolve) => {
      request.onsuccess = () => resolve(request.result as KeptRecord[]);
      request.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/**
 * Puts and deletes the records in ONE transaction: a move (the new key put,
 * the old one deleted) happens whole or not at all, never the delete alone.
 * True only once it has completed. False when it failed (or there is no
 * storage: `storageUnavailable`).
 */
export async function writeBatch(
  puts: readonly KeptRecord[],
  deletes: readonly string[],
  strict: boolean,
): Promise<boolean> {
  if (puts.length === 0 && deletes.length === 0) return true;
  const db = await openDb();
  if (!db) return false;
  try {
    const transaction = writeTransaction(db, strict);
    const store = transaction.objectStore(STORE);
    for (const record of puts) store.put(record);
    for (const key of deletes) store.delete(key);
    return await done(transaction);
  } catch {
    // Keeping work on the computer is best-effort: a full disk or a
    // private window must not break the editor.
    return false;
  }
}

/** Writes the records; `strict` and the result as for `writeBatch`. */
export const putMany = (records: readonly KeptRecord[], strict: boolean) =>
  writeBatch(records, [], strict);

/** Deletes the records with these keys; `strict` and the result as for `writeBatch`. */
export const deleteMany = (keys: readonly string[], strict: boolean) =>
  writeBatch([], keys, strict);
