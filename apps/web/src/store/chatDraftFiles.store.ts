import { CHAT_MAX_ATTACHMENTS_PER_MESSAGE } from "@veolms/contracts";
import { useSyncExternalStore } from "react";

import {
  chatCacheGetMany,
  chatCacheGetPrefixed,
  chatCacheSetMany,
} from "../lib/chatCacheDb";
import { holdPageReloadWhile } from "../lib/chunk-reload";
import type { OutgoingFile } from "../services/chat";
import { authStore } from "./auth.store";
import { chatMediaEdits, type MediaEditState } from "./chatMediaEdits.store";

/**
 * Photos, videos and files picked and not sent, per chat, with what was done
 * to them in the editor: kept on this device like an unsent text
 * (chatDrafts.store.ts), so they survive leaving the chat and reloading.
 * Signing out deletes them, here and in the chats' browser copy.
 *
 * On the device each file's bytes have an entry of their own, written once;
 * the chat's entry holds their order and edits.
 */
interface StoredDraft {
  roomId: string;
  files: Omit<OutgoingFile, "file" | "previewUrl">[];
  /** By file: its edits and their undo steps (plain data). */
  edits: Record<string, Pick<MediaEditState, "image" | "video">>;
}

const NONE: OutgoingFile[] = [];
const EDITS_WRITE_DELAY_MS = 500;

let drafts = new Map<string, OutgoingFile[]>();
/** The files (by id) each chat has in the browser copy. */
let onDevice = new Map<string, Set<string>>();
/** The files (by id) read back from the browser copy: a reload keeps them. */
let safe = new Set<string>();
/** By chat: the edits made and not on disk yet (counted, see `keep`). */
let unwritten = new Map<string, number>();
/** The account whose files these are. */
let loadedFor: string | null = null;
/** The reading of the browser copy, then one write after another. */
let writing: Promise<void> = Promise.resolve();
const editTimers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

const accountId = () => authStore.getState().user?.id ?? null;
const chatPrefix = (account: string) => `${account}:draft-files:`;
const chatKey = (account: string, roomId: string) =>
  `${chatPrefix(account)}${roomId}`;
const fileKey = (account: string, localId: string) =>
  `${account}:draft-file:${localId}`;

/**
 * While a picked file, or an edit to one, is in this tab only (still being
 * written, or no space for it), the app does not reload itself.
 */
holdPageReloadWhile(
  () =>
    [...drafts.values()].some((files) =>
      files.some((file) => !safe.has(file.localId)),
    ) || [...unwritten.keys()].some((roomId) => drafts.has(roomId)),
);

function changed() {
  for (const listener of listeners) listener();
}

function reset() {
  for (const files of drafts.values()) {
    for (const file of files) {
      if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
    }
  }
  for (const timer of editTimers.values()) clearTimeout(timer);
  editTimers.clear();
  drafts = new Map();
  onDevice = new Map();
  safe = new Set();
  unwritten = new Map();
}

function load() {
  const account = accountId();
  if (!account || loadedFor === account) return;
  loadedFor = account;
  // What another account left in this tab is not this one's.
  reset();
  const mine = drafts;
  // Written to only once read, so what is there is never written over.
  writing = writing
    .then(() => read(account, () => loadedFor === account && drafts === mine))
    .catch(() => {});
}

async function read(account: string, current: () => boolean) {
  const kept = await chatCacheGetPrefixed<StoredDraft>(chatPrefix(account));
  if (!kept?.length || !current()) return;
  const all = kept.flatMap((draft) => draft.files);
  const blobs = await chatCacheGetMany<Blob>(
    all.map((file) => fileKey(account, file.localId)),
  );
  if (!current()) return;
  const bytes = new Map(all.map((file, at) => [file.localId, blobs[at]]));
  for (const { roomId, files, edits } of kept) {
    onDevice.set(roomId, new Set(files.map((file) => file.localId)));
    const back: OutgoingFile[] = [];
    for (const file of files) {
      const blob = bytes.get(file.localId);
      // Its bytes never reached the device (no space): nothing to send.
      if (!blob) continue;
      safe.add(file.localId);
      const shown = file.kind === "image" || file.kind === "video";
      back.push({
        ...file,
        file: blob,
        previewUrl: shown ? URL.createObjectURL(blob) : null,
      });
      const edited = edits[file.localId];
      if (edited) chatMediaEdits.set(file.localId, edited);
    }
    // Picked while the browser copy was read: they come after.
    const together = [...back, ...(drafts.get(roomId) ?? [])];
    if (together.length > 0) {
      drafts.set(roomId, together.slice(0, CHAT_MAX_ATTACHMENTS_PER_MESSAGE));
    }
  }
  changed();
}

/** Brings the browser copy of a chat's files in step with this tab's. */
function keep(roomId: string) {
  const account = accountId();
  if (!account) return;
  writing = writing
    .then(async () => {
      // Signed out meanwhile: nothing of that person is written again.
      if (accountId() !== account || loadedFor !== account) return;
      const files = drafts.get(roomId) ?? NONE;
      const edited = unwritten.get(roomId);
      const had = onDevice.get(roomId) ?? new Set<string>();
      const has = new Set(files.map((file) => file.localId));
      const entries: [string, unknown][] = files
        .filter((file) => !had.has(file.localId))
        .map((file) => [fileKey(account, file.localId), file.file]);
      const gone = [...had]
        .filter((localId) => !has.has(localId))
        .map((localId) => fileKey(account, localId));
      if (files.length > 0) {
        const draft: StoredDraft = { roomId, files: [], edits: {} };
        for (const { file: _bytes, previewUrl: _url, ...rest } of files) {
          draft.files.push(rest);
          const { image, video } = chatMediaEdits.get(rest.localId);
          if (image || video) draft.edits[rest.localId] = { image, video };
        }
        entries.push([chatKey(account, roomId), draft]);
      } else {
        gone.push(chatKey(account, roomId));
      }
      onDevice.set(roomId, has);
      // Not one made while this was being written: it has its own write.
      if (
        (await chatCacheSetMany(entries, gone)) &&
        unwritten.get(roomId) === edited
      ) {
        unwritten.delete(roomId);
      }
      // A write that finds no space says nothing: read back to know.
      const mine = safe;
      const unproven = [...has].filter((localId) => !mine.has(localId));
      if (unproven.length === 0) return;
      const kept = await chatCacheGetMany<Blob>(
        unproven.map((localId) => fileKey(account, localId)),
      );
      unproven.forEach((localId, at) => {
        if (kept[at]) mine.add(localId);
      });
    })
    .catch(() => {});
}

// An edit is kept a moment after it is made (a slider makes many).
chatMediaEdits.onChange((localId) => {
  for (const [roomId, files] of drafts) {
    if (!files.some((file) => file.localId === localId)) continue;
    unwritten.set(roomId, (unwritten.get(roomId) ?? 0) + 1);
    clearTimeout(editTimers.get(roomId));
    editTimers.set(
      roomId,
      setTimeout(() => {
        editTimers.delete(roomId);
        keep(roomId);
      }, EDITS_WRITE_DELAY_MS),
    );
    return;
  }
});

function get(roomId: string): OutgoingFile[] {
  return (loadedFor === accountId() && drafts.get(roomId)) || NONE;
}

function show(roomId: string, files: OutgoingFile[]) {
  if (files.length > 0) drafts.set(roomId, files);
  else drafts.delete(roomId);
  changed();
}

export const chatDraftFiles = {
  /** Adds, removes or reorders a chat's files, whichever chat is open. */
  update(roomId: string, next: (files: OutgoingFile[]) => OutgoingFile[]) {
    load();
    show(roomId, next(get(roomId)));
    keep(roomId);
  },
  /**
   * They are being sent: off the screen now. The browser copy stays until
   * the returned function is called (the message is safe by itself), so a
   * tab closed in between loses nothing.
   */
  take(roomId: string): () => void {
    clearTimeout(editTimers.get(roomId));
    editTimers.delete(roomId);
    show(roomId, NONE);
    return () => keep(roomId);
  },
};

/** The session ended; the kept copies go with the chats' browser copy. */
export function forgetChatDraftFiles() {
  reset();
  loadedFor = null;
  changed();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  // Another tab may sign another account in.
  const unsubscribe = authStore.subscribe(() => {
    load();
    listener();
  });
  return () => {
    listeners.delete(listener);
    unsubscribe();
  };
}

/** The files that wait in a chat (its box, and the chat list). */
export function useChatDraftFiles(roomId: string): OutgoingFile[] {
  return useSyncExternalStore(
    subscribe,
    () => get(roomId),
    () => NONE,
  );
}
