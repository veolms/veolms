import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
} from "react";

import { cn } from "../lib/utils";
import { measureEmojiAnchor } from "./emojiAnchor";
import type { EmojiSuggestion } from "./emojiShortcodeData";

export function EmojiSuggestions({
  textareaRef,
  anchorIndex,
  listboxId,
  optionIds,
  suggestions,
  activeIndex,
  loading,
  onPick,
  onActiveChange,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  anchorIndex: number;
  listboxId: string;
  optionIds: readonly string[];
  suggestions: readonly EmojiSuggestion[];
  activeIndex: number;
  loading: boolean;
  onPick: (suggestion: EmojiSuggestion) => void;
  onActiveChange: (index: number) => void;
}) {
  const trayRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  const positionTray = useCallback(() => {
    const tray = trayRef.current;
    const pointer = pointerRef.current;
    const area = textareaRef.current;
    if (
      !tray ||
      !pointer ||
      !area ||
      !(tray.offsetParent instanceof HTMLElement)
    )
      return;
    const anchor = measureEmojiAnchor(area, anchorIndex);
    if (!anchor) return;
    const parent = tray.offsetParent;
    const bounds = parent.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportLeft = viewport?.offsetLeft ?? 0;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportRight =
      viewportLeft + (viewport?.width ?? document.documentElement.clientWidth);
    const viewportBottom =
      viewportTop + (viewport?.height ?? window.innerHeight);
    const gap = 8;
    const edge = viewportLeft + gap;
    const left = Math.max(
      edge,
      Math.min(anchor.x - 12, viewportRight - tray.offsetWidth - gap),
    );
    const above = anchor.top - tray.offsetHeight - gap;
    const below = anchor.bottom + gap;
    const useBelow =
      above < viewportTop + gap &&
      below + tray.offsetHeight <= viewportBottom - gap;
    const top = useBelow ? below : Math.max(viewportTop + gap, above);
    tray.style.left = `${left - bounds.left - parent.clientLeft + parent.scrollLeft}px`;
    tray.style.top = `${top - bounds.top - parent.clientTop + parent.scrollTop}px`;
    pointer.style.left = `${Math.max(8, Math.min(tray.offsetWidth - 8, anchor.x - left))}px`;
    pointer.style.top = useBelow ? "0" : "100%";
    pointer.style.rotate = useBelow ? "45deg" : "225deg";
    tray.style.visibility = "visible";
  }, [anchorIndex, textareaRef]);

  useLayoutEffect(() => {
    positionTray();
  });

  useLayoutEffect(() => {
    const area = textareaRef.current;
    if (!area) return;
    const observer = new ResizeObserver(positionTray);
    observer.observe(area);
    if (trayRef.current) observer.observe(trayRef.current);
    window.addEventListener("scroll", positionTray, true);
    window.addEventListener("resize", positionTray);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", positionTray);
    viewport?.addEventListener("scroll", positionTray);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", positionTray, true);
      window.removeEventListener("resize", positionTray);
      viewport?.removeEventListener("resize", positionTray);
      viewport?.removeEventListener("scroll", positionTray);
    };
  }, [positionTray, textareaRef]);

  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    const option =
      list?.querySelectorAll<HTMLElement>('[role="option"]')[activeIndex];
    if (!list || !option) return;
    const listBox = list.getBoundingClientRect();
    const optionBox = option.getBoundingClientRect();
    if (optionBox.left < listBox.left) {
      list.scrollLeft -= listBox.left - optionBox.left;
    } else if (optionBox.right > listBox.right) {
      list.scrollLeft += optionBox.right - listBox.right;
    }
  }, [activeIndex, suggestions]);

  return (
    <div
      ref={trayRef}
      className="invisible absolute z-40 w-max max-w-[min(28rem,calc(100vw-1rem),100%)] rounded-xl border border-(--chat-line) bg-(--chat-in) shadow-[0_18px_48px_rgb(0_0_0/0.3)]"
    >
      <span
        ref={pointerRef}
        aria-hidden="true"
        className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 border-t border-l border-(--chat-line) bg-(--chat-in)"
      />
      <div
        ref={listRef}
        id={listboxId}
        role="listbox"
        aria-label="Emoji suggestions"
        aria-orientation="horizontal"
        aria-busy={loading || undefined}
        className="flex max-h-14 items-center gap-1 overflow-x-auto p-1"
      >
        {suggestions.length === 0 ? (
          <p
            role="status"
            className="m-0 px-3 py-2 text-[0.84rem] text-(--muted)"
          >
            {loading ? "Loading emoji…" : "No emoji found"}
          </p>
        ) : (
          suggestions.map((suggestion, index) => (
            <button
              key={suggestion.unified}
              id={optionIds[index]}
              type="button"
              role="option"
              aria-label={suggestion.name}
              aria-selected={index === activeIndex}
              title={suggestion.name}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => onActiveChange(index)}
              onClick={() => onPick(suggestion)}
              className={cn(
                "flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-[1.4rem] leading-none hover:bg-(--chat-hover)",
                index === activeIndex && "bg-(--chat-selected)",
              )}
            >
              <span aria-hidden="true">{suggestion.emoji}</span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
