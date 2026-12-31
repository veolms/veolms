/**
 * Chat messages on their way, kept on this device (IndexedDB) from the
 * moment Send is pressed until the server has them: the text, and the
 * files themselves (a voice message, photos, documents), which are too big
 * for localStorage. A tab closed, a laptop asleep or a connection lost
 * mid-send no longer loses the message: the app sends it when it is open
 * again (services/chat/chat.outbox.ts).
 *
 * Every message carries the account it belongs to and is only ever sent
 * for that account. It goes the way of everything else done here and not
 * sent (lib/waitingActionsDb.ts): deleted once the learner, who is asked, is
 * signed out, or when another account signs in; a session that runs out
 * keeps it for when they are back. Kept here, apart from the chat code, so
 * signing out can delete it without loading chat.
 *
 * Two stores: `messages` (small, rewritten as a message changes) and
 * `files` (each file's bytes, written once).
 */

export const CHAT_OUTBOX_DB = "veolms-chat-outbox";
/** Told to this tab's chat code (if loaded) when the session ends. */
export const CHAT_OUTBOX_FORGOTTEN = "veolms:chat-outbox-forgotten";
const MESSAGES = "messages";
const FILES = "files";

let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(CHAT_OUTBOX_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore(MESSAGES, { keyPath: "clientId" }).createIndex(
          "account",
          "account",
        );
        db.createObjectStore(FILES);
      };
      request.onsuccess = () => {
        const db = request.result;
        // Another tab deleting the database (sign-out) closes ours.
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

/** One write transaction; true once it is on disk. */
async function write(
  stores: string[],
  work: (tx: IDBTransaction) => void,
): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(stores, "readwrite");
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
      work(tx);
    } catch {
      resolve(false);
    }
  });
}

/** A message as kept: its own fields, with the account it belongs to. */
export interface StoredOutgoing {
  clientId: string;
  account: string;
  roomId: string;
  createdAt: string;
  [field: string]: unknown;
}

function fileKey(clientId: string, localId: string) {
  return `${clientId}:${localId}`;
}

/**
 * Keeps a new message with its files. True when all of it is on disk;
 * false when this browser can't keep it (private mode, no space): it is
 * then sent from memory only, as before.
 */
export function keepOutgoing(
  message: StoredOutgoing,
  files: { localId: string; blob: Blob }[],
): Promise<boolean> {
  return write([MESSAGES, FILES], (tx) => {
    const fileStore = tx.objectStore(FILES);
    for (const file of files) {
      fileStore.put(file.blob, fileKey(message.clientId, file.localId));
    }
    tx.objectStore(MESSAGES).put(message);
  });
}

/** Updates a kept message (its status, its uploaded files); not its bytes. */
export function updateOutgoing(message: StoredOutgoing): Promise<boolean> {
  return write([MESSAGES], (tx) => {
    const store = tx.objectStore(MESSAGES);
    // Only while it is still kept: a message sent or discarded meanwhile
    // (here or in another tab) is not brought back.
    const existing = store.get(message.clientId);
    existing.onsuccess = () => {
      if (existing.result) store.put(message);
    };
  });
}

/** Sent or discarded: the message and its files go. */
export function dropOutgoing(
  clientId: string,
  localIds: readonly string[],
): Promise<boolean> {
  return write([MESSAGES, FILES], (tx) => {
    tx.objectStore(MESSAGES).delete(clientId);
    const files = tx.objectStore(FILES);
    for (const localId of localIds) files.delete(fileKey(clientId, localId));
  });
}

/**
 * A message as it is kept now, whichever tab wrote it. Null: sent or
 * discarded by another tab. Undefined: this browser can't tell.
 */
export async function readOutgoing(
  clientId: string,
): Promise<StoredOutgoing | null | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const request = db
        .transaction(MESSAGES)
        .objectStore(MESSAGES)
        .get(clientId);
      request.onsuccess = () =>
        resolve((request.result as StoredOutgoing | undefined) ?? null);
      request.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/**
 * The account's kept messages, oldest first, each with its files' bytes
 * (by local id). A file whose bytes are missing comes back as null.
 */
export async function listOutgoing(account: string): Promise<
  {
    message: StoredOutgoing;
    files: Map<string, Blob | null>;
  }[]
> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([MESSAGES, FILES]);
      const request = tx.objectStore(MESSAGES).index("account").getAll(account);
      const out: {
        message: StoredOutgoing;
        files: Map<string, Blob | null>;
      }[] = [];
      request.onsuccess = () => {
        const fileStore = tx.objectStore(FILES);
        for (const message of request.result as StoredOutgoing[]) {
          const entry = { message, files: new Map<string, Blob | null>() };
          out.push(entry);
          const localIds = (
            (message.files as { localId: string }[] | undefined) ?? []
          ).map((file) => file.localId);
          for (const localId of localIds) {
            const read = fileStore.get(fileKey(message.clientId, localId));
            read.onsuccess = () =>
              entry.files.set(
                localId,
                read.result instanceof Blob ? read.result : null,
              );
          }
        }
      };
      tx.oncomplete = () =>
        resolve(
          out.sort((a, b) =>
            a.message.createdAt.localeCompare(b.message.createdAt),
          ),
        );
      tx.onerror = () => resolve([]);
      tx.onabort = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/** How many of the account's messages the server does not have. */
export async function countOutgoing(account: string): Promise<number> {
  return (await listOutgoing(account)).length;
}

/** Deletes what any other account left here. */
export async function dropOutgoingOfOthers(account: string): Promise<void> {
  await write([MESSAGES, FILES], (tx) => {
    const messages = tx.objectStore(MESSAGES);
    const all = messages.getAll() as IDBRequest<StoredOutgoing[]>;
    all.onsuccess = () => {
      for (const message of all.result) {
        if (message.account === account) continue;
        messages.delete(message.clientId);
        tx.objectStore(FILES).delete(
          IDBKeyRange.bound(
            fileKey(message.clientId, ""),
            fileKey(message.clientId, "\uffff"),
          ),
        );
      }
    };
  });
}

/** This tab lets go of its messages (the session ended). */
export function leaveChatOutbox() {
  // chat.outbox.ts listens.
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(CHAT_OUTBOX_FORGOTTEN));
  }
}

/** Deletes everything kept (the learner signed out). */
export function forgetChatOutbox() {
  leaveChatOutbox();
  if (typeof indexedDB === "undefined") return;
  const pending = opening;
  opening = null;
  void pending?.then((db) => db?.close());
  try {
    indexedDB.deleteDatabase(CHAT_OUTBOX_DB);
  } catch {
    // Nothing kept, or the browser refuses: nothing to do.
  }
}
