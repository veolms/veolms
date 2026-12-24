import { useEffect, useSyncExternalStore } from "react";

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
}

type Voices = Record<string, DraftVoice>;

let voices = new Map<string, DraftVoice>();
/** The account whose recordings were read from this device. */
let loadedFor: string | null = null;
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
  void chatCacheGet<Voices>(storageKey(account)).then((kept) => {
    if (!kept || loadedFor !== account) return;
    // One recorded meanwhile is newer than the kept one.
    voices = new Map([...Object.entries(kept), ...voices]);
    changed();
  });
}

function keep(roomId: string, voice: DraftVoice | null) {
  const account = accountId();
  if (!account) return;
  if (voice) voices.set(roomId, voice);
  else if (!voices.delete(roomId)) return;
  changed();
  writing = writing.then(async () => {
    const kept = {
      ...(await chatCacheGet<Voices>(storageKey(account))),
    };
    // Signed out meanwhile: nothing of that person is written again.
    if (accountId() !== account) return;
    if (voice) kept[roomId] = voice;
    else delete kept[roomId];
    await chatCacheSetMany([[storageKey(account), kept]]);
  });
}

export const chatDraftVoices = {
  set: (roomId: string, voice: DraftVoice) => keep(roomId, voice),
  delete: (roomId: string) => keep(roomId, null),
};

/** The session ended; the kept copies go with the chats' browser copy. */
export function forgetChatDraftVoices() {
  voices = new Map();
  loadedFor = null;
  changed();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The recording that waits in a chat (its box, and the chat list). */
export function useChatDraftVoice(roomId: string): DraftVoice | undefined {
  useEffect(load, []);
  return useSyncExternalStore(
    subscribe,
    () => voices.get(roomId),
    () => undefined,
  );
}
