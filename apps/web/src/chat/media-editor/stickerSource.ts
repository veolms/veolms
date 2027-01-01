/**
 * Where stickers come from. None is registered yet: the owner chooses the
 * source (the plan's decision 1), and until then the sticker button is not
 * shown. A source gives its groups and answers a search; its pictures must
 * allow being read by the page (CORS), or they could not be sent.
 */
export interface Sticker {
  id: string;
  src: string;
  label: string;
  /** Width ÷ height. */
  ratio: number;
}

export interface StickerGroup {
  id: string;
  title: string;
  stickers: Sticker[];
}

export interface StickerSource {
  id: string;
  /** Shown under the panel when the source's terms ask for it. */
  credit?: string;
  groups: (signal: AbortSignal) => Promise<StickerGroup[]>;
  search?: (query: string, signal: AbortSignal) => Promise<Sticker[]>;
}

let source: StickerSource | null = null;
const listeners = new Set<() => void>();

export function setStickerSource(next: StickerSource | null) {
  source = next;
  for (const listener of listeners) listener();
}

export function getStickerSource(): StickerSource | null {
  return source;
}

export function onStickerSource(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Recent and favourite stickers, kept on this device. */
const KEY = "veolms.chat.stickers";
const MAX_RECENT = 24;

interface Kept {
  recent: Sticker[];
  favourites: Sticker[];
}

export function keptStickers(): Kept {
  try {
    const saved = JSON.parse(
      localStorage.getItem(KEY) ?? "{}",
    ) as Partial<Kept>;
    return {
      recent: Array.isArray(saved.recent) ? saved.recent : [],
      favourites: Array.isArray(saved.favourites) ? saved.favourites : [],
    };
  } catch {
    return { recent: [], favourites: [] };
  }
}

function keep(next: Kept) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private windows: not kept.
  }
}

export function noteRecentSticker(sticker: Sticker) {
  const kept = keptStickers();
  keep({
    ...kept,
    recent: [
      sticker,
      ...kept.recent.filter((item) => item.id !== sticker.id),
    ].slice(0, MAX_RECENT),
  });
}

/** Added to the favourites, or taken out; whether it is one now. */
export function toggleFavouriteSticker(sticker: Sticker): boolean {
  const kept = keptStickers();
  const had = kept.favourites.some((item) => item.id === sticker.id);
  keep({
    ...kept,
    favourites: had
      ? kept.favourites.filter((item) => item.id !== sticker.id)
      : [sticker, ...kept.favourites],
  });
  return !had;
}
