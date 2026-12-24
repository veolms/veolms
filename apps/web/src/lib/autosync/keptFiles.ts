/**
 * Files chosen for a form whose upload hasn't finished, kept on this device
 * (IndexedDB) so a reload, a closed tab or a lost connection doesn't lose
 * them: the field carries on with them when it is open again.
 *
 * Each file is kept under its account and the field it was chosen for (its
 * slot), and for 7 days at most. Nothing here throws: a browser that can't
 * keep a file (private mode, no space) just uploads it from memory.
 */
import { authStore } from "../../store/auth.store";

const DB_NAME = "veolms-kept-files";
const STORE = "files";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface KeptRecord {
  key: string;
  account: string;
  slot: string;
  time: number;
  name: string;
  type: string;
  blob: Blob;
}

let opening: Promise<IDBDatabase | null> | null = null;

function prune(db: IDBDatabase) {
  try {
    const request = db
      .transaction(STORE, "readwrite")
      .objectStore(STORE)
      .openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (Date.now() - (cursor.value as KeptRecord).time > MAX_AGE_MS) {
        cursor.delete();
      }
      cursor.continue();
    };
  } catch {
    // Read again the next time it is opened.
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: "key" });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        prune(db);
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

/** One write transaction; true once it is on disk. */
async function write(
  work: (store: IDBObjectStore, account: string) => void,
): Promise<boolean> {
  const account = authStore.getState().user?.id;
  if (!account) return false;
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
      work(tx.objectStore(STORE), account);
    } catch {
      resolve(false);
    }
  });
}

const keyOf = (account: string, slot: string) => `${account}:${slot}`;

/** Every record of one account whose slot starts with `prefix`. */
const rangeOf = (account: string, prefix: string) =>
  IDBKeyRange.bound(keyOf(account, prefix), keyOf(account, `${prefix}\uffff`));

/** Keeps the file chosen for a slot, over any kept before. */
export function keepFile(slot: string, file: File): Promise<boolean> {
  return write((store, account) => {
    store.put({
      key: keyOf(account, slot),
      account,
      slot,
      time: Date.now(),
      name: file.name,
      type: file.type,
      blob: file,
    } satisfies KeptRecord);
  });
}

export async function readKeptFile(slot: string): Promise<File | null> {
  const account = authStore.getState().user?.id;
  if (!account) return null;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const request = db
        .transaction(STORE)
        .objectStore(STORE)
        .get(keyOf(account, slot));
      request.onsuccess = () => {
        const kept = request.result as KeptRecord | undefined;
        resolve(
          kept && Date.now() - kept.time <= MAX_AGE_MS
            ? new File([kept.blob], kept.name, { type: kept.type })
            : null,
        );
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function forgetKeptFile(slot: string): Promise<boolean> {
  return write((store, account) => {
    store.delete(keyOf(account, slot));
  });
}

/** Forgets every file whose slot starts with `prefix`. */
export function forgetKeptFiles(prefix: string): Promise<boolean> {
  return write((store, account) => {
    store.delete(rangeOf(account, prefix));
  });
}

/** Renames slots: what was kept under `from…` is now under `to…`. */
export function moveKeptFiles(from: string, to: string): Promise<boolean> {
  return write((store, account) => {
    const request = store.openCursor(rangeOf(account, from));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const record = cursor.value as KeptRecord;
      const slot = `${to}${record.slot.slice(from.length)}`;
      store.put({ ...record, slot, key: keyOf(account, slot) });
      cursor.delete();
      cursor.continue();
    };
  });
}

/**
 * For a list whose slots are places (cards with no ids): after the items are
 * put in a new order, `order[place]` being the old place of each, their
 * files go with them. A file of a removed item is forgotten.
 */
export function reorderKeptFiles(
  slotOf: (place: number) => string,
  count: number,
  order: readonly number[],
): Promise<boolean> {
  return write((store, account) => {
    const kept: (KeptRecord | undefined)[] = [];
    let waiting = count;
    for (let place = 0; place < count; place += 1) {
      const request = store.get(keyOf(account, slotOf(place)));
      request.onsuccess = () => {
        kept[place] = request.result as KeptRecord | undefined;
        if (--waiting > 0) return;
        for (let old = 0; old < count; old += 1) {
          store.delete(keyOf(account, slotOf(old)));
        }
        order.forEach((old, next) => {
          const record = kept[old];
          if (!record) return;
          const slot = slotOf(next);
          store.put({ ...record, slot, key: keyOf(account, slot) });
        });
      };
    }
  });
}
