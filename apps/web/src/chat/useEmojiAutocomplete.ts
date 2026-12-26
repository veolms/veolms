import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";

import {
  findEmojiShortcode,
  getEmojiSuggestions,
  type EmojiSuggestion,
} from "./emojiShortcodeData";
import { findEmoticon, getEmoticonSuggestions } from "./emoticonData";

function findTrigger(area: HTMLTextAreaElement) {
  if (area.selectionStart !== area.selectionEnd) return null;
  const caret = area.selectionStart;
  const emoticon = findEmoticon(area.value, caret);
  const shortcode = findEmojiShortcode(area.value, caret);
  // A fragment such as :p can be an emoticon or the start of :party:.
  const useEmoticon = emoticon && (!shortcode || emoticon.end >= shortcode.end);
  const span = useEmoticon ? emoticon : shortcode;
  return (
    span && {
      ...span,
      key: JSON.stringify([
        span.start,
        span.end,
        area.value.slice(span.start, span.end),
      ]),
      emoticon: useEmoticon ? emoticon.emoticon : undefined,
      query: useEmoticon ? undefined : shortcode?.query,
    }
  );
}

type Trigger = NonNullable<ReturnType<typeof findTrigger>>;

export function useEmojiAutocomplete({
  textareaRef,
  blocked,
  maxLength,
  onInsert,
  onLimit,
  shouldSuppress,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  blocked: boolean;
  maxLength: number;
  onInsert: (value: string) => void;
  onLimit?: () => void;
  shouldSuppress?: (area: HTMLTextAreaElement) => boolean;
}) {
  const listboxId = useId();
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [result, setResult] = useState<{
    trigger: Trigger;
    items: readonly EmojiSuggestion[];
  } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [keyboardSelected, setKeyboardSelected] = useState(false);
  const dismissed = useRef<string | null>(null);
  const lastCaret = useRef<number | null>(null);
  const composing = useRef(false);
  // A shortcode is being typed: Left and Right choose from the list. For a
  // smiley, or after the caret was moved, they keep moving the caret.
  const typed = useRef(false);

  const clear = useCallback(() => {
    dismissed.current = null;
    lastCaret.current = null;
    setTrigger(null);
    setActiveIndex(0);
    setKeyboardSelected(false);
  }, []);

  function refresh(area: HTMLTextAreaElement, fromTyping = false) {
    if (blocked || composing.current || shouldSuppress?.(area)) {
      clear();
      return;
    }
    const next = findTrigger(area);
    if (!next) {
      clear();
      return;
    }
    if (dismissed.current === next.key) return;
    dismissed.current = null;
    const moved =
      trigger?.key !== next.key || lastCaret.current !== area.selectionStart;
    // A selection event right after typing reports the same place: still typing.
    if (fromTyping || moved)
      typed.current = fromTyping && next.query !== undefined;
    if (moved) {
      setActiveIndex(0);
      setKeyboardSelected(false);
    }
    lastCaret.current = area.selectionStart;
    setTrigger((current) => (current?.key === next.key ? current : next));
  }

  const refreshNativeSelection = useEffectEvent((event: Event) => {
    const area = textareaRef.current;
    if (area && event.target === area && document.activeElement === area) {
      refresh(area);
    }
  });

  useEffect(() => {
    // React onSelect can coalesce changes that return to the same position.
    // The native event also follows programmatic textarea caret moves.
    const onSelect = (event: Event) => refreshNativeSelection(event);
    document.addEventListener("select", onSelect, true);
    return () => document.removeEventListener("select", onSelect, true);
  }, []);

  useEffect(() => {
    if (!trigger || blocked || trigger.query === undefined) return;
    let live = true;
    const finish = (items: readonly EmojiSuggestion[]) => {
      if (live) setResult({ trigger, items });
    };
    void getEmojiSuggestions(trigger.query).then(finish, () => finish([]));
    return () => {
      live = false;
    };
  }, [trigger, blocked]);

  const suggestions = trigger?.emoticon
    ? getEmoticonSuggestions(trigger.emoticon)
    : result && result.trigger === trigger
      ? result.items
      : [];
  const loading = trigger?.query !== undefined && result?.trigger !== trigger;
  const visible = !!trigger && !blocked && (loading || suggestions.length > 0);
  const optionIds = suggestions.map(
    (_, index) => `${listboxId}-option-${index}`,
  );

  function pick(suggestion: EmojiSuggestion) {
    const area = textareaRef.current;
    const current = area && findTrigger(area);
    if (!visible || !area || !current || current.key !== trigger?.key) {
      clear();
      return;
    }
    const value =
      area.value.slice(0, current.start) +
      suggestion.emoji +
      area.value.slice(current.end);
    dismissed.current = current.key;
    setTrigger(null);
    if (value.length > maxLength) {
      onLimit?.();
      return;
    }
    onInsert(value);
    const caret = current.start + suggestion.emoji.length;
    requestAnimationFrame(() => {
      if (textareaRef.current !== area || area.value !== value) return;
      area.focus({ preventScroll: true });
      area.setSelectionRange(caret, caret);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      !visible ||
      composing.current ||
      event.nativeEvent.isComposing ||
      findTrigger(event.currentTarget)?.key !== trigger?.key
    )
      return false;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismissed.current = trigger?.key ?? null;
      setTrigger(null);
      return true;
    }
    if (
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      !suggestions.length
    )
      return false;
    const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    if (horizontal && !typed.current && !keyboardSelected) return false;
    if (horizontal || event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
      const rtl =
        horizontal && getComputedStyle(event.currentTarget).direction === "rtl";
      const direction = forward !== rtl ? 1 : -1;
      setActiveIndex(
        (current) =>
          (current + direction + suggestions.length) % suggestions.length,
      );
      setKeyboardSelected(true);
      return true;
    }
    const selected = suggestions[activeIndex];
    if (
      selected &&
      (event.key === "Tab" || (event.key === "Enter" && keyboardSelected))
    ) {
      event.preventDefault();
      pick(selected);
      return true;
    }
    return false;
  }

  return {
    clear,
    refresh,
    onKeyDown,
    onCompositionStart() {
      composing.current = true;
      clear();
    },
    onCompositionEnd(area: HTMLTextAreaElement) {
      composing.current = false;
      refresh(area, true);
    },
    aria: {
      "aria-controls": visible ? listboxId : undefined,
      "aria-activedescendant":
        visible && keyboardSelected ? optionIds[activeIndex] : undefined,
    },
    tray:
      visible && trigger
        ? {
            textareaRef,
            anchorIndex: trigger.start,
            listboxId,
            optionIds,
            suggestions,
            activeIndex,
            loading,
            onPick: pick,
            onActiveChange: setActiveIndex,
          }
        : null,
  };
}
