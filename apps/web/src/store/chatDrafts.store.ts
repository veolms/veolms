import { useSyncExternalStore } from "react";

import { holdPageReloadWhile } from "../lib/chunk-reload";

/**
 * Unsent messages, per chat, kept on this device (WhatsApp and Telegram
 * keep a draft until it is sent): they survive switching chats and
 * reloading, and the chat list shows "Draft: …". Forgotten at sign-out
 * (store/accountBrowserState.ts).
 */
const STORAGE_KEY = "veolms.chat.drafts";
/** Who was picked with "@" in a draft: chat id -> [person id, name]. */
const MENTIONS_KEY = "veolms.chat.draftMentions";
/** Whose drafts are stored: they are never another account's. */
const OWNER_KEY = "veolms.chat.draftsOwner";
const MAX_DRAFTS = 50;
/** WhatsApp's message length: a draft up to this is always stored whole. */
const ALWAYS_STORED = 65_536;
/**
 * Longer drafts are stored whole while all drafts together stay under this.
 * The browser gives the whole site about five million characters.
 */
const STORED_ROOM = 1_000_000;
const WRITE_DELAY_MS = 400;

/** A write is due, or the last one failed: a reload would lose words. */
let writeDue = false;
let writeFailed = false;

/** The account last signed in on this page: what is typed here is theirs. */
let owner: string | null = null;
let drafts: Map<string, string> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
/** Open message boxes, told of text moved into their chat's draft. */
const arrivals = new Map<string, (text: string) => void>();

/** Nothing when another account's: a tab still open as them may have saved. */
function stored(key: string): string | null {
  const by = window.localStorage.getItem(OWNER_KEY);
  return owner && by && by !== owner ? null : window.localStorage.getItem(key);
}

function load(): Map<string, string> {
  if (drafts) return drafts;
  drafts = new Map();
  if (typeof window === "undefined") return drafts;
  try {
    const saved = JSON.parse(stored(STORAGE_KEY) ?? "{}") as Record<
      string,
      unknown
    >;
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
    const saved = JSON.parse(stored(MENTIONS_KEY) ?? "{}") as Record<
      string,
      [string, string][]
    >;
    mentioned = new Map(Object.entries(saved));
  } catch {
    // Unreadable or blocked storage: kept for this visit.
  }
  return mentioned;
}

/** Drafts stored shortened at the last save (whole only for this visit). */
let shortened = new Set<string>();
/** Why the person is told: a draft too long, or the device's storage full. */
type NotKept = "too-long" | "storage-full";
/** Said to the open message box; with none open, to the next one. */
let untold: NotKept | null = null;
let tell: ((why: NotKept) => void) | undefined;
/** A full storage is said once, not at every write that fails after it. */
let fullSaid = false;

function say(why: NotKept) {
  if (tell) tell(why);
  else untold = why;
}

const shorten = (text: string) => text.slice(0, ALWAYS_STORED);

// Not on disk whole: the app does not reload itself.
holdPageReloadWhile(
  () =>
    // A due write counts with no draft left too: the last one's removal.
    writeDue || (Boolean(drafts?.size) && (writeFailed || shortened.size > 0)),
);

/** Writes the drafts, and says when one did not fit whole. */
function writeDrafts() {
  const all = [...load()];
  let room = all.reduce(
    (left, [, text]) => left - Math.min(text.length, ALWAYS_STORED),
    STORED_ROOM,
  );
  const cut = new Set<string>();
  // Newest first: what is being typed is the last to be shortened.
  const stored = all
    .reverse()
    .map(([roomId, text]): [string, string] => {
      const extra = text.length - ALWAYS_STORED;
      if (extra <= 0) return [roomId, text];
      if (extra <= room) {
        room -= extra;
        return [roomId, text];
      }
      cut.add(roomId);
      return [roomId, shorten(text)];
    })
    .reverse();
  const write = (entries: [string, string][]) => {
    // Another tab may have stored another account's name.
    if (owner) window.localStorage.setItem(OWNER_KEY, owner);
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries)),
    );
  };
  writeFailed = true;
  try {
    write(stored);
    writeFailed = false;
  } catch {
    // The rest of the site has filled the storage: the long ones give way.
    for (const [roomId, text] of stored) {
      if (text.length > ALWAYS_STORED) cut.add(roomId);
    }
    write(stored.map(([roomId, text]) => [roomId, shorten(text)]));
    writeFailed = false;
  } finally {
    const news = [...cut].some((roomId) => !shortened.has(roomId));
    shortened = cut;
    // Not even the shortened ones could be written: nothing typed is kept.
    if (writeFailed) {
      if (!fullSaid && all.length) {
        fullSaid = true;
        say("storage-full");
      }
    } else {
      // Filled again later, it is said again.
      fullSaid = false;
      if (news) say("too-long");
    }
  }
}

function save() {
  clearTimeout(timer);
  writeDue = true;
  timer = setTimeout(() => {
    writeDue = false;
    try {
      writeDrafts();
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
      all.set(roomId, text);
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
    this.add(to, typed);
    this.delete(from);
  },
  /** Puts text into a chat's draft, after what is there. */
  add(roomId: string, text: string) {
    const there = this.get(roomId);
    const joined = there ? `${there}\n${text}` : text;
    this.set(roomId, joined);
    arrivals.get(roomId)?.(joined);
  },
  onArrival(roomId: string, listener: (text: string) => void) {
    arrivals.set(roomId, listener);
    return () => {
      if (arrivals.get(roomId) === listener) arrivals.delete(roomId);
    };
  },
  /** Told when what was typed could not be stored whole on this device. */
  onNotKept(listener: (why: NotKept) => void) {
    tell = listener;
    if (untold) listener(untold);
    untold = null;
    return () => {
      if (tell === listener) tell = undefined;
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
 * The account signed in. Drafts of another one are forgotten, also those a
 * closed page left on this device. Stored before owners were: this one's.
 */
export function claimChatDrafts(accountId: string) {
  try {
    const by = window.localStorage.getItem(OWNER_KEY);
    if ([owner, by].some((id) => id && id !== accountId)) {
      forgetChatDrafts();
    }
    window.localStorage.setItem(OWNER_KEY, accountId);
  } catch {
    // Blocked storage: only this visit's drafts are there.
    if (owner && owner !== accountId) forgetChatDrafts();
  }
  owner = accountId;
}

export function forgetChatDrafts() {
  clearTimeout(timer);
  drafts = new Map();
  mentioned = new Map();
  shortened = new Set();
  untold = null;
  fullSaid = false;
  writeDue = false;
  writeFailed = false;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(MENTIONS_KEY);
    window.localStorage.removeItem(OWNER_KEY);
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
