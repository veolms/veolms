import { useSyncExternalStore } from "react";

import { chatCacheChange, chatCacheGetPrefixed } from "../lib/chatCacheDb";
import { holdPageReloadWhile } from "../lib/chunk-reload";
import { authStore } from "./auth.store";

/**
 * A voice message recorded and not sent, per chat, kept on this device like
 * an unsent text (chatDrafts.store.ts): it survives leaving the chat and
 * reloading. Signing out deletes it, here and in the chats' browser copy.
 * Each chat has an entry of its own, so tabs never write over each other's.
 */
export interface DraftVoice {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  waveform: number[];
  roomId: string;
  /**
   * Which recording this is, and the id its message is sent with: the server
   * keeps one message per id, so it can only ever be sent once.
   */
  clientId: string;
}

/**
 * Undo put a recording back and its message may still go out: no tab sends it
 * before the time kept under this key. It moves on while Undo runs, so only a
 * closed tab lets it pass.
 */
const heldKey = (account: string, clientId: string) =>
  `${account}:held-voice:${clientId}`;
const COMES_BACK_MS = 120_000;
/** A browser may let a tab in the background do this only once a minute. */
const MOVE_ON_MS = 30_000;

let voices = new Map<string, DraftVoice>();
/** The account whose recordings were read from this device. */
let loadedFor: string | null = null;
/** Chats changed here since that reading began: it is older than they are. */
let changedRooms = new Set<string>();
/** Recordings (by id) known to have reached the browser copy. */
const stored = new Set<string>();
// One not there yet (or refused there) is only in this tab: the app does not
// reload itself over it.
holdPageReloadWhile(() =>
  [...voices.values()].some((voice) => !stored.has(voice.clientId)),
);
const listeners = new Set<() => void>();
/** One write after another, in the order they were asked for. */
let writing: Promise<void> = Promise.resolve();

const accountPrefix = (account: string) => `${account}:draft-voice:`;
const storageKey = (account: string, roomId: string) =>
  `${accountPrefix(account)}${roomId}`;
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
  const changedMeanwhile = new Set<string>();
  changedRooms = changedMeanwhile;
  void chatCacheGetPrefixed<DraftVoice>(accountPrefix(account)).then((kept) => {
    if (!kept || loadedFor !== account || changedRooms !== changedMeanwhile)
      return;
    for (const voice of kept) {
      if (changedMeanwhile.has(voice.roomId)) continue;
      stored.add(voice.clientId);
      voices.set(voice.roomId, voice);
    }
    changed();
  });
}

function set(
  roomId: string,
  recording: Omit<DraftVoice, "roomId" | "clientId">,
  clientId: string = crypto.randomUUID(),
) {
  const account = accountId();
  if (!account) return;
  load();
  const voice = { ...recording, roomId, clientId };
  changedRooms.add(roomId);
  voices.set(roomId, voice);
  changed();
  writing = writing.then(async () => {
    // Signed out meanwhile: nothing of that person is written again.
    if (accountId() !== account) return;
    if (await chatCacheChange(storageKey(account, roomId), () => voice))
      stored.add(voice.clientId);
  });
}

/** Off the screen here; the browser copy is another matter. */
function hide(voice: DraftVoice) {
  if (voices.get(voice.roomId) !== voice) return false;
  changedRooms.add(voice.roomId);
  voices.delete(voice.roomId);
  changed();
  return true;
}

/** Deletes the browser copy, unless another recording has its place by now. */
function forget({ roomId, clientId }: DraftVoice) {
  const account = accountId();
  if (!account) return writing;
  writing = writing.then(async () => {
    if (accountId() !== account) return;
    await chatCacheChange<DraftVoice>(storageKey(account, roomId), (kept) =>
      kept?.clientId === clientId ? undefined : kept,
    );
  });
  return writing;
}

/** Keeps every tab from sending a recording for this long; 0: no longer. */
function hold(clientId: string, ms: number) {
  const account = accountId();
  if (!account) return;
  writing = writing.then(async () => {
    if (accountId() !== account) return;
    await chatCacheChange<number>(heldKey(account, clientId), () =>
      ms ? Date.now() + ms : undefined,
    );
  });
}

/** Recordings Undo put back whose message may still go out (by id). */
const comingBack = new Set<string>();

/** Recordings this tab is sending, each with how to let go of it. */
const claims = new Map<string, () => void>();

/**
 * Only one tab sends a recording: it holds this lock until the recording is
 * handed over, and a closed tab lets go of it by itself.
 */
function claim(clientId: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !("locks" in navigator))
    return Promise.resolve(true);
  return new Promise((resolve) => {
    navigator.locks
      .request(
        `veolms-chat-draft-voice:${clientId}`,
        { ifAvailable: true },
        (lock) => {
          resolve(Boolean(lock));
          if (!lock) return undefined;
          return new Promise<void>((release) => claims.set(clientId, release));
        },
      )
      // Refused: as without locks. The server keeps one message per id.
      .catch(() => resolve(true));
  });
}

function letGo(clientId: string) {
  claims.get(clientId)?.();
  claims.delete(clientId);
}

/**
 * Takes a waiting recording off the screen to send it; false when another
 * tab sends it (it stays on this screen), or has sent or deleted it. The browser copy stays until
 * `handedOver`: a tab closed before that finds it waiting again.
 */
async function take(voice: DraftVoice): Promise<boolean> {
  const account = accountId();
  if (!account || voices.get(voice.roomId) !== voice) return false;
  if (comingBack.has(voice.clientId)) return false;
  await writing;
  const claimed = await claim(voice.clientId);
  // Pressed twice (the first press takes it off the screen), or another tab is
  // sending it: it stays here, as that tab may close before it is sent.
  if (!claimed) return false;
  const kept = stored.has(voice.clientId)
    ? await chatCacheGetPrefixed<DraftVoice>(storageKey(account, voice.roomId))
    : undefined;
  // One that another tab recorded over was not sent by that: it still goes,
  // and the newer one stays.
  const available = !kept || kept.length > 0;
  const held = await chatCacheGetPrefixed<number>(
    heldKey(account, voice.clientId),
  );
  if ((held?.[0] ?? 0) > Date.now()) {
    // Its message went out after all: another tab only still showed it.
    if (held?.[0] === Infinity) hide(voice);
    letGo(voice.clientId);
    return false;
  }
  // Pressed twice, or another account by now.
  const taken = accountId() === account && hide(voice) && available;
  if (!taken) letGo(voice.clientId);
  return taken;
}

/**
 * Undo puts the recording of a message for later back before the server is
 * asked to let go of it, so no newer one takes its place meanwhile. Until the
 * answer (`true`: it stays) no tab can send it. Null: the chat has another one.
 */
function putBack(
  roomId: string,
  recording: Omit<DraftVoice, "roomId" | "clientId">,
) {
  load();
  if (voices.has(roomId)) return null;
  const clientId = crypto.randomUUID();
  // Before its copy: another tab that finds that finds this too.
  hold(clientId, COMES_BACK_MS);
  set(roomId, recording, clientId);
  const voice = voices.get(roomId);
  if (!voice) return null;
  comingBack.add(clientId);
  // The time stands still in a tab the browser froze; its lock stays.
  const claimed = claim(clientId);
  const movesOn = setInterval(() => hold(clientId, COMES_BACK_MS), MOVE_ON_MS);
  return (stays: boolean) => {
    clearInterval(movesOn);
    comingBack.delete(clientId);
    if (!stays && hide(voice)) void forget(voice);
    // Not back after all: a tab that still shows it never sends it.
    hold(clientId, stays ? 0 : Infinity);
    // Only once that is on disk, and before this tab's own next Send asks.
    writing = writing.then(async () => {
      await claimed;
      letGo(clientId);
    });
  };
}

export const chatDraftVoices = {
  set,
  putBack,
  delete: (voice: DraftVoice) => {
    if (hide(voice)) void forget(voice);
  },
  take,
  /** Safe with the messages on their way, or sent: the browser copy goes. */
  handedOver: (voice: DraftVoice) =>
    void forget(voice).then(() => letGo(voice.clientId)),
};

/** The session ended; the kept copies go with the chats' browser copy. */
export function forgetChatDraftVoices() {
  voices = new Map();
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
