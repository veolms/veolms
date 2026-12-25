import { useSyncExternalStore } from "react";

import { chatCacheGet, chatCacheSetMany } from "../lib/chatCacheDb";
import { authStore } from "./auth.store";

/**
 * A voice message recorded and not sent, per chat, kept on this device like
 * an unsent text (chatDrafts.store.ts): it survives leaving the chat and
 * reloading. Signing out deletes it, here and in the chats' browser copy.
 */
export interface DraftVoice {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  waveform: number[];
  /**
   * The id its message is sent with, whichever tab or visit sends it: the
   * server keeps one message per id, so it can only ever be sent once.
   */
  clientId?: string;
}

type Voices = Record<string, DraftVoice>;

let voices = new Map<string, DraftVoice>();
/** The account whose recordings were read from this device. */
let loadedFor: string | null = null;
/** Chats whose recording is known to be in the browser copy. */
let stored = new Set<string>();
const listeners = new Set<() => void>();
/** One write after another: each reads what is kept before it changes it. */
let writing: Promise<void> = Promise.resolve();

const storageKey = (account: string) => `${account}:draft-voices`;
const accountId = () => authStore.getState().user?.id ?? null;

function changed() {
  for (const listener of listeners) listener();
}

function load() {
  const account = accountId();
  if (!account || loadedFor === account) return;
  loadedFor = account;
  // What another account left in this tab is not this one's.
  voices = new Map();
  stored = new Set();
  void chatCacheGet<Voices>(storageKey(account)).then((kept) => {
    if (!kept || loadedFor !== account) return;
    for (const roomId of Object.keys(kept)) stored.add(roomId);
    // One recorded meanwhile is newer than the kept one.
    voices = new Map([...Object.entries(kept), ...voices]);
    changed();
  });
}

/** Changes the browser copy of the recordings, with `roomId`'s changed. */
function write(roomId: string, change: (kept: Voices) => void) {
  const account = accountId();
  if (!account) return;
  writing = writing.then(async () => {
    const kept = {
      ...(await chatCacheGet<Voices>(storageKey(account))),
    };
    // Signed out meanwhile: nothing of that person is written again.
    if (accountId() !== account) return;
    change(kept);
    await chatCacheSetMany([[storageKey(account), kept]]);
    // Read back: a full browser store keeps nothing and says nothing.
    const now = await chatCacheGet<Voices>(storageKey(account));
    if (now?.[roomId]) stored.add(roomId);
    else stored.delete(roomId);
  });
}

function keep(roomId: string, voice: DraftVoice | null) {
  if (!accountId()) return;
  load();
  if (voice) voices.set(roomId, voice);
  else if (!voices.delete(roomId)) return;
  changed();
  write(roomId, (kept) => {
    if (voice) kept[roomId] = voice;
    else delete kept[roomId];
  });
}

/**
 * Takes a waiting recording off the screen to send it; false when another
 * tab sent or deleted it meanwhile. The browser copy stays until
 * `handedOver`: a tab closed before that finds it waiting again.
 */
async function take(roomId: string, voice: DraftVoice): Promise<boolean> {
  const account = accountId();
  if (!account || voices.get(roomId) !== voice) return false;
  await writing;
  const wasStored = stored.has(roomId);
  const kept = wasStored
    ? await chatCacheGet<Voices>(storageKey(account))
    : undefined;
  // Pressed twice, or another account by now.
  if (accountId() !== account || voices.get(roomId) !== voice) return false;
  voices.delete(roomId);
  changed();
  return !kept || Boolean(kept[roomId]);
}

/** Safe with the messages on their way, or sent: the browser copy goes. */
function handedOver(roomId: string, voice: DraftVoice) {
  write(roomId, (kept) => {
    // A newer recording made in this chat meanwhile stays.
    if (kept[roomId]?.clientId === voice.clientId) delete kept[roomId];
  });
}

export const chatDraftVoices = {
  set: (roomId: string, voice: DraftVoice) =>
    keep(roomId, { ...voice, clientId: crypto.randomUUID() }),
  delete: (roomId: string) => keep(roomId, null),
  take,
  handedOver,
};

/** The session ended; the kept copies go with the chats' browser copy. */
export function forgetChatDraftVoices() {
  voices = new Map();
  stored = new Set();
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

/** The recording that waits in a chat (its box, and the chat list). */
export function useChatDraftVoice(roomId: string): DraftVoice | undefined {
  return useSyncExternalStore(
    subscribe,
    () => (loadedFor === accountId() ? voices.get(roomId) : undefined),
    () => undefined,
  );
}
