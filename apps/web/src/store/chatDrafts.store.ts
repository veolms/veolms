import { useSyncExternalStore } from "react";

import { holdPageReload } from "../lib/chunk-reload";

/**
 * Unsent messages, per chat, kept on this device (WhatsApp and Telegram
 * keep a draft until it is sent): they survive switching chats and
 * reloading, and the chat list shows "Draft: …". Forgotten at sign-out
 * (store/accountBrowserState.ts).
 */
const STORAGE_KEY = "veolms.chat.drafts";
/** Who was picked with "@" in a draft: chat id -> [person id, name]. */
const MENTIONS_KEY = "veolms.chat.draftMentions";
const MAX_DRAFTS = 50;
/** WhatsApp's message length: far past what can be sent, so a long text
    being shortened is never cut by saving it. */
export const CHAT_DRAFT_MAX_LENGTH = 65_536;
const MAX_LENGTH = CHAT_DRAFT_MAX_LENGTH;
const WRITE_DELAY_MS = 400;

let drafts: Map<string, string> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
/** Open message boxes, told of text moved into their chat's draft. */
const arrivals = new Map<string, (text: string) => void>();

function load(): Map<string, string> {
  if (drafts) return drafts;
  drafts = new Map();
  if (typeof window === "undefined") return drafts;
  try {
    const saved = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "{}",
    ) as Record<string, unknown>;
    for (const [roomId, text] of Object.entries(saved)) {
      if (typeof text === "string" && text) drafts.set(roomId, text);
    }
  } catch {
    // Unreadable or blocked storage: drafts last for this visit.
  }
  return drafts;
}

let mentioned: Map<string, [string, string][]> | null = null;

function loadMentions(): Map<string, [string, string][]> {
  if (mentioned) return mentioned;
  mentioned = new Map();
  if (typeof window === "undefined") return mentioned;
  try {
    const saved = JSON.parse(
      window.localStorage.getItem(MENTIONS_KEY) ?? "{}",
    ) as Record<string, [string, string][]>;
    mentioned = new Map(Object.entries(saved));
  } catch {
    // Unreadable or blocked storage: kept for this visit.
  }
  return mentioned;
}

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(Object.fromEntries(load())),
      );
      window.localStorage.setItem(
        MENTIONS_KEY,
        JSON.stringify(Object.fromEntries(loadMentions())),
      );
    } catch {
      // Private windows: kept for this visit only.
    }
  }, WRITE_DELAY_MS);
}

function changed() {
  save();
  for (const listener of listeners) listener();
}

export const chatDrafts = {
  get(roomId: string): string | undefined {
    return load().get(roomId);
  },
  set(roomId: string, text: string) {
    const all = load();
    if (!text.trim()) {
      const hadMentions = loadMentions().delete(roomId);
      if (!all.delete(roomId) && !hadMentions) return;
    } else {
      // Newest last; the oldest drafts go first past the limit.
      all.delete(roomId);
      all.set(roomId, text.slice(0, MAX_LENGTH));
      while (all.size > MAX_DRAFTS) {
        const oldest = all.keys().next().value;
        if (oldest === undefined) break;
        all.delete(oldest);
        loadMentions().delete(oldest);
      }
    }
    changed();
  },
  delete(roomId: string) {
    const hadMentions = loadMentions().delete(roomId);
    if (load().delete(roomId) || hadMentions) changed();
  },
  /**
   * Puts one chat's draft after another's: a chat just created takes what
   * was typed before it was there. Its box may be open already, with a text
   * of its own that the next keystroke would save over the moved one.
   */
  move(from: string, to: string) {
    const typed = this.get(from);
    if (!typed) return;
    const there = this.get(to);
    const joined = there ? `${there}\n${typed}` : typed;
    this.set(to, joined);
    this.delete(from);
    arrivals.get(to)?.(joined);
  },
  onArrival(roomId: string, listener: (text: string) => void) {
    arrivals.set(roomId, listener);
    return () => {
      if (arrivals.get(roomId) === listener) arrivals.delete(roomId);
    };
  },
  mentions(roomId: string): [string, string][] {
    return loadMentions().get(roomId) ?? [];
  },
  addMention(roomId: string, personId: string, name: string) {
    const others = this.mentions(roomId).filter(([id]) => id !== personId);
    loadMentions().set(roomId, [...others, [personId, name]]);
    save();
  },
};

/**
 * Photos and files picked but not sent, per chat, for this visit (files
 * can't be stored like text): leaving a chat and coming back keeps them,
 * as in WhatsApp.
 */
const draftFiles = new Map<string, unknown[]>();
export const chatDraftFiles = {
  get<T>(roomId: string): T[] {
    return (draftFiles.get(roomId) as T[] | undefined) ?? [];
  },
  set<T>(roomId: string, files: readonly T[]) {
    if (files.length === 0) draftFiles.delete(roomId);
    else draftFiles.set(roomId, [...files]);
    holdWhileUnsent();
  },
};

/**
 * Unsent files live in memory only (typed text and voice recordings are kept
 * on the device): while there are any, the app does not reload itself.
 */
let releaseReload: (() => void) | undefined;
function holdWhileUnsent() {
  if (draftFiles.size > 0) {
    releaseReload ??= holdPageReload();
  } else {
    releaseReload?.();
    releaseReload = undefined;
  }
}

export function forgetChatDrafts() {
  clearTimeout(timer);
  draftFiles.clear();
  holdWhileUnsent();
  drafts = new Map();
  mentioned = new Map();
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(MENTIONS_KEY);
  } catch {
    // Nothing kept to forget.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A chat's draft, kept current as it is typed (chat list). */
export function useChatDraft(roomId: string): string | undefined {
  return useSyncExternalStore(
    subscribe,
    () => chatDrafts.get(roomId),
    () => undefined,
  );
}
