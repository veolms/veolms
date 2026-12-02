import { HeartIcon as Heart } from "@phosphor-icons/react/Heart";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { useEffect, useMemo, useRef, useState } from "react";

import { FilterChips } from "../../components/FilterChips";
import { fuzzyMatches } from "../../lib/fuzzySearch";
import { cn } from "../../lib/utils";
import {
  keptStickers,
  noteRecentSticker,
  toggleFavouriteSticker,
  type Sticker,
  type StickerGroup,
  type StickerSource,
} from "./stickerSource";

/**
 * Stickers: recent, favourites and the source's groups as tabs, a search
 * box, and the stickers in titled groups.
 */
export function StickerPanel({
  source,
  onPick,
  height,
  className,
}: {
  source: StickerSource;
  onPick: (sticker: Sticker) => void;
  height: number | string;
  className?: string;
}) {
  const [groups, setGroups] = useState<StickerGroup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [kept, setKept] = useState(keptStickers);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("recent");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    source
      .groups(controller.signal)
      .then(setGroups)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [source, attempt]);

  const [found, setFound] = useState<Sticker[] | null>(null);
  useEffect(() => {
    const words = query.trim();
    if (!words || !source.search) {
      setFound(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      source.search!(words, controller.signal)
        .then(setFound)
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, source]);

  const all = useMemo<StickerGroup[]>(
    () =>
      [
        { id: "recent", title: "Recent", stickers: kept.recent },
        { id: "favourites", title: "Favourites", stickers: kept.favourites },
        ...(groups ?? []),
      ].filter((group) => group.stickers.length > 0),
    [groups, kept],
  );
  const words = query.trim();
  const results = words
    ? (found ??
      (groups ?? [])
        .flatMap((group) => group.stickers)
        .filter((sticker) => fuzzyMatches(words, sticker.label)))
    : null;
  const current = all.some((group) => group.id === tab) ? tab : all[0]?.id;

  const grid = (stickers: Sticker[], title: string) => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))] gap-1">
      {stickers.map((sticker) => {
        const favourite = kept.favourites.some((f) => f.id === sticker.id);
        return (
          <div
            key={`${title}-${sticker.id}`}
            className="group/sticker relative"
          >
            <button
              type="button"
              aria-label={sticker.label}
              title={sticker.label}
              onClick={() => {
                noteRecentSticker(sticker);
                onPick(sticker);
              }}
              className="flex aspect-square w-full cursor-pointer items-center justify-center rounded-xl border-0 bg-transparent p-1.5 hover:bg-(--chat-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)"
            >
              <img
                src={sticker.src}
                alt=""
                loading="lazy"
                crossOrigin="anonymous"
                draggable={false}
                className="max-h-full max-w-full object-contain"
              />
            </button>
            <button
              type="button"
              aria-label={
                favourite
                  ? `Remove ${sticker.label} from favourites`
                  : `Add ${sticker.label} to favourites`
              }
              onClick={() => {
                toggleFavouriteSticker(sticker);
                setKept(keptStickers());
              }}
              className={cn(
                "absolute top-0 right-0 inline-flex size-6 cursor-pointer items-center justify-center rounded-full border-0 bg-(--chat-panel) p-0 shadow focus-visible:opacity-100",
                favourite
                  ? "text-red-500"
                  : "text-(--muted) opacity-0 transition-opacity group-hover/sticker:opacity-100 [@media(hover:none)]:opacity-70",
              )}
            >
              <Heart size={13} weight={favourite ? "fill" : "regular"} />
            </button>
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      role="dialog"
      aria-label="Stickers"
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border border-solid border-(--chat-line) bg-(--chat-panel) shadow-[0_18px_48px_rgb(0_0_0/0.3)]",
        className,
      )}
      style={{ height }}
    >
      {all.length > 1 && !words ? (
        <FilterChips
          className="shrink-0 px-3 pt-3"
          ariaLabel="Sticker groups"
          items={all.map(({ id, title }) => ({ id, label: title }))}
          value={current ?? ""}
          onChange={(id) => {
            setTab(id);
            listRef.current
              ?.querySelector(`[data-group="${CSS.escape(id)}"]`)
              ?.scrollIntoView({ block: "start" });
          }}
        />
      ) : null}
      <label className="m-3 flex h-10 shrink-0 items-center gap-2 rounded-full bg-(--chat-input) px-4 text-(--muted)">
        <MagnifyingGlass size={17} aria-hidden="true" />
        <span className="sr-only">Search stickers</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search stickers"
          className="min-w-0 flex-1 border-0 bg-transparent text-[0.9rem] text-(--text) outline-none placeholder:text-(--muted)"
        />
      </label>
      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3"
      >
        {failed ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center text-[0.88rem] text-(--muted)">
            Stickers couldn’t be loaded.
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="h-9 cursor-pointer rounded-full border border-solid border-(--chat-line-strong) bg-transparent px-4 font-semibold text-(--accent-ink) hover:bg-(--chat-hover)"
            >
              Try again
            </button>
          </div>
        ) : results ? (
          results.length > 0 ? (
            grid(results, "results")
          ) : (
            <p className="m-0 py-8 text-center text-[0.88rem] text-(--muted)">
              No stickers found
            </p>
          )
        ) : groups === null && all.length === 0 ? (
          <div
            aria-busy="true"
            aria-label="Loading stickers"
            className="grid grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))] gap-1"
          >
            {Array.from({ length: 12 }, (_, i) => (
              <span
                key={i}
                className="aspect-square animate-pulse rounded-xl bg-(--chat-hover)"
              />
            ))}
          </div>
        ) : (
          all.map((group) => (
            <section key={group.id} data-group={group.id}>
              <h3 className="m-0 py-2 text-[0.8rem] font-semibold text-(--muted)">
                {group.title}
              </h3>
              {grid(group.stickers, group.id)}
            </section>
          ))
        )}
      </div>
      {source.credit ? (
        <p className="m-0 shrink-0 border-t border-solid border-(--chat-line) px-3 py-1.5 text-center text-[0.7rem] text-(--muted)">
          {source.credit}
        </p>
      ) : null}
    </div>
  );
}
