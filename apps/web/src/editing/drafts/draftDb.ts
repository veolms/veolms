import type { KeptRecord } from "./types";

const DB_NAME = "veolms-editor-drafts";
const DB_VERSION = 1;
const STORE = "fields";
const BY_PAGE = "byPage";

let opening: Promise<IDBDatabase | null> | null = null;

/** The database, or null where IndexedDB cannot be used (never throws). */
function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (opening) return opening;
  opening = new Promise((resolve) => {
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
        // Another tab upgrading later must not wait on this one.
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

function done(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => resolve();
    transaction.onabort = () => resolve();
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
 * record of the course (its own and all its lessons').
 */
export async function listForPage(
  userId: string,
  courseId: string,
  lessonId: string | null,
): Promise<KeptRecord[]> {
  const db = await openDb();
  if (!db) return [];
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
      request.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

/** Writes the records in one transaction. */
export async function putMany(
  records: readonly KeptRecord[],
  strict: boolean,
): Promise<void> {
  if (records.length === 0) return;
  const db = await openDb();
  if (!db) return;
  try {
    const transaction = writeTransaction(db, strict);
    const store = transaction.objectStore(STORE);
    for (const record of records) store.put(record);
    await done(transaction);
  } catch {
    // Keeping work on the computer is best-effort: a full disk or a
    // private window must not break the editor.
  }
}

/**
 * Deletes the records with these keys in one transaction; `strict` as for
 * `putMany`.
 */
export async function deleteMany(
  keys: readonly string[],
  strict: boolean,
): Promise<void> {
  if (keys.length === 0) return;
  const db = await openDb();
  if (!db) return;
  try {
    const transaction = writeTransaction(db, strict);
    const store = transaction.objectStore(STORE);
    for (const key of keys) store.delete(key);
    await done(transaction);
  } catch {
    // See putMany.
  }
}
