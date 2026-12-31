/**
 * What a learner did (a comment, a like, a read mark, a setting), kept on
 * this device (IndexedDB) from the moment they did it until the server has
 * it: services/waitingActions.ts sends it. Like Chat's own list
 * (lib/chatOutboxDb.ts), and kept apart from the sending for the same
 * reason: signing out asks about it and deletes it without loading that.
 * The quizzes of downloaded courses are kept beside it, under the same rules.
 *
 * Every action carries its account and is only ever sent for that account.
 * All of them go when the learner signs out or another account signs in. A
 * session that only ran out keeps them, for when the same learner is back:
 * nobody asked them about unsent work.
 */

import type { BulkQuizAnswersRequest } from "@veolms/contracts";

import { forgetChatOutbox } from "./chatOutboxDb";
import type { KeptQuiz } from "./keptQuizzesDb";
import type { LocalComposerAttachment } from "../services/learning-interactions/attachment-model";

const DB = "veolms-waiting-actions";
const ACTIONS = "actions";
/** The quizzes of downloaded courses: lib/keptQuizzesDb.ts. */
const QUIZZES = "quizzes";
type Store = typeof ACTIONS | typeof QUIZZES;

export interface WaitingAction {
  /** Also the new entry's id on the server: sent again, it is the same one. */
  id: string;
  account: string;
  /** Its place in the order. */
  at: number;
  /** Actions of one lane go one after another, in order. */
  lane: string;
  /** The newest action with this key takes the place of an earlier one. */
  key?: string;
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  /** Uploaded first; their ids go into the body as `attachmentIds`. */
  files?: readonly LocalComposerAttachment[];
  /** The body says how long ago it was done (`ageMs`). */
  tellsAge?: boolean;
  /** Something the learner wrote: never dropped without telling them. */
  written?: {
    kind: "comment" | "question" | "note" | "reply" | "quiz";
    text: string;
    /** A quiz's is the id of its try. */
    clientId: string;
    courseId?: string;
    lessonId?: string;
    /** A reply's comment. */
    threadId?: string;
    /** The note that was changed; without it the note is new. */
    noteId?: string;
  };
  /** Why the server would not take it. */
  refused?: string;
}

let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => {
        for (const store of [ACTIONS, QUIZZES])
          request.result.createObjectStore(store, { keyPath: "id" });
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

/**
 * What `work` asked for; `failed` when this browser keeps nothing. It is
 * given the first of several stores, and reaches the others from there.
 */
export async function inStore<T>(
  mode: IDBTransactionMode,
  failed: T,
  work: (store: IDBObjectStore) => IDBRequest<T> | null,
  name: Store | readonly [Store, ...Store[]] = ACTIONS,
): Promise<T> {
  forgetIfAgreed();
  const db = await openDb();
  if (!db) return failed;
  return new Promise((resolve) => {
    try {
      const names = typeof name === "string" ? ([name] as const) : name;
      const tx = db.transaction([...names], mode);
      const request = work(tx.objectStore(names[0]));
      tx.oncomplete = () => resolve(request ? request.result : failed);
      tx.onerror = () => resolve(failed);
      tx.onabort = () => resolve(failed);
    } catch {
      resolve(failed);
    }
  });
}

/** Marks the quiz an action hands in, with the answers that are sent. */
function markHandedIn(
  quizzes: IDBObjectStore,
  { written, body }: WaitingAction,
) {
  const all = quizzes.getAll() as IDBRequest<KeptQuiz[]>;
  all.onsuccess = () => {
    const quiz = all.result.find(
      ({ attempt }) => attempt && attempt.id === written?.clientId,
    );
    if (!quiz?.attempt) return;
    const answers = body?.answers as BulkQuizAnswersRequest["answers"];
    quizzes.put({
      ...quiz,
      attempt: {
        ...quiz.attempt,
        answers: Object.fromEntries(
          answers.map((item) => [item.questionId, item.responseValue]),
        ),
      },
      begun: true,
      handedIn: true,
    } satisfies KeptQuiz);
  };
}

/**
 * Keeps an action in place of an earlier one with its key, also one another
 * tab put there. True once it is on disk. The quiz it hands in is marked in
 * the same step: the app may be closed right after, and one sent but not
 * marked would look like it is still to be handed in.
 */
export async function keepAction(action: WaitingAction): Promise<boolean> {
  const work = (store: IDBObjectStore) => {
    if (action.written?.kind === "quiz" && !action.refused) {
      markHandedIn(store.transaction.objectStore(QUIZZES), action);
    }
    if (action.key !== undefined) {
      const all = store.getAll() as IDBRequest<WaitingAction[]>;
      all.onsuccess = () => {
        for (const other of all.result) {
          if (
            other.key === action.key &&
            other.account === action.account &&
            other.id !== action.id
          )
            store.delete(other.id);
        }
      };
    }
    return store.put(action) as IDBRequest<IDBValidKey | null>;
  };
  const key = await inStore("readwrite", null, work, [ACTIONS, QUIZZES]);
  return key !== null;
}

export const dropAction = (id: string) =>
  inStore<undefined>("readwrite", undefined, (store) => store.delete(id));

/** Whether it is still kept: not sent by another tab, nor deleted, meanwhile. */
export const isActionKept = async (id: string) =>
  (await inStore<number>("readonly", 0, (store) => store.count(id))) > 0;

/** The account's actions in order. Those of any other account are deleted. */
export async function listActions(account: string): Promise<WaitingAction[]> {
  const all = await inStore<WaitingAction[]>("readonly", [], (store) =>
    store.getAll(),
  );
  for (const action of all) {
    if (action.account !== account) void dropAction(action.id);
  }
  return all
    .filter((action) => action.account === account)
    .sort((a, b) => a.at - b.at);
}

/** How many of the account's actions the server does not have. */
export async function countActions(account: string): Promise<number> {
  const all = await inStore<WaitingAction[]>("readonly", [], (store) =>
    store.getAll(),
  );
  return all.filter((action) => action.account === account).length;
}

const FORGET_KEY = "veolms-forget-waiting-actions";
let isSigningOut = false;

const isToBeForgotten = () => {
  try {
    return localStorage.getItem(FORGET_KEY) !== null;
  } catch {
    return false;
  }
};

/**
 * The learner agreed to lose what waits, but it is only deleted once they
 * are signed out: without internet that fails, and they keep it. Written
 * down meanwhile: a page closed before the answer deletes it when the app
 * is next open. `false`: still signed in after all.
 */
export function setSigningOut(value: boolean): void {
  isSigningOut = value;
  try {
    if (value) localStorage.setItem(FORGET_KEY, "1");
    else localStorage.removeItem(FORGET_KEY);
  } catch {
    // No storage: then nothing waits on this device either.
  }
}

/** A page closed while signing out left the deleting to this one. */
export function forgetIfAgreed(): void {
  if (!isSigningOut && isToBeForgotten()) forgetWaitingActions();
}

/** Signed out: everything not sent is deleted, chat messages too. */
export function forgetWaitingActions(): void {
  setSigningOut(false);
  forgetChatOutbox();
  if (typeof indexedDB === "undefined") return;
  const pending = opening;
  opening = null;
  void pending?.then((db) => db?.close());
  try {
    indexedDB.deleteDatabase(DB);
  } catch {
    // Nothing kept, or the browser refuses: nothing to do.
  }
}
