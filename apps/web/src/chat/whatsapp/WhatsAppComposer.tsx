import { PaperPlaneRightIcon as PaperPlaneRight } from "@phosphor-icons/react/PaperPlaneRight";
import { SmileyIcon as Smiley } from "@phosphor-icons/react/Smiley";
import { WHATSAPP_CHAT_TEXT_MAX } from "@veolms/contracts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useDeviceDraft } from "../../lib/autosync";
import { useChatProfile } from "../../services/chat";
import { isTouchOnlyDevice, useChatPrefs } from "../../store/chatPrefs.store";
import { chatIconButton } from "../ChatControls";
import { EmojiPanel } from "../EmojiPanel";
import { EmojiSuggestions } from "../EmojiSuggestions";
import { useEmojiAutocomplete } from "../useEmojiAutocomplete";

export const WHATSAPP_COMPOSER_ID = "whatsapp-composer";
const MAX_HEIGHT = 128;

export function WhatsAppComposer({
  chatId,
  onSend,
}: {
  chatId: string;
  onSend: (text: string) => void;
}) {
  const { value: text, setValue: setText } = useDeviceDraft({
    key: { entity: "whatsapp-chat", entityId: chatId, scope: "reply" },
    initialValue: "",
  });
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const autocomplete = useEmojiAutocomplete({
    textareaRef: boxRef,
    blocked: emojiOpen,
    maxLength: WHATSAPP_CHAT_TEXT_MAX,
    onInsert: setText,
  });
  const clearAutocomplete = autocomplete.clear;
  useEffect(() => clearAutocomplete(), [chatId, clearAutocomplete]);

  // As Chat's own box: Settings › Chats › Enter is send.
  const prefs = useChatPrefs();
  const accountEnterToSend = useChatProfile().data?.enterToSend ?? true;
  const enterToSend = isTouchOnlyDevice()
    ? prefs.phoneEnterToSend
    : accountEnterToSend;

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  useEffect(() => {
    if (!isTouchOnlyDevice()) boxRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!emojiOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
      } else if (emojiRef.current?.contains(event.target as Node)) return;
      setEmojiOpen(false);
    };
    document.addEventListener("keydown", close, true);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close, true);
      document.removeEventListener("pointerdown", close);
    };
  }, [emojiOpen]);

  function insert(emoji: string) {
    const box = boxRef.current;
    const start = box?.selectionStart ?? text.length;
    const end = box?.selectionEnd ?? start;
    const next = text.slice(0, start) + emoji + text.slice(end);
    if (next.length > WHATSAPP_CHAT_TEXT_MAX) return;
    setText(next);
    requestAnimationFrame(() =>
      box?.setSelectionRange(start + emoji.length, start + emoji.length),
    );
  }

  function send() {
    const words = text.trim();
    if (!words) return;
    onSend(words);
    clearAutocomplete();
    setText("");
    setEmojiOpen(false);
    boxRef.current?.focus({ preventScroll: true });
  }

  return (
    <div className="relative flex items-end gap-1.5 px-2 pt-2">
      {autocomplete.tray ? <EmojiSuggestions {...autocomplete.tray} /> : null}
      <div ref={emojiRef} className="relative flex">
        {emojiOpen ? (
          <EmojiPanel
            onPick={insert}
            className="absolute bottom-full left-0 z-30 mb-2 w-[min(22rem,calc(100vw-1rem))]"
          />
        ) : null}
        <button
          type="button"
          className={`${chatIconButton} size-11`}
          onClick={() => {
            clearAutocomplete();
            setEmojiOpen((open) => !open);
          }}
          aria-label="Emoji"
          aria-expanded={emojiOpen}
        >
          <Smiley size={24} />
        </button>
      </div>
      <label className="flex min-h-11 min-w-0 flex-1 items-center rounded-2xl bg-(--chat-input) px-3.5 focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-(--accent)">
        <span className="sr-only">Type a message</span>
        <textarea
          id={WHATSAPP_COMPOSER_ID}
          ref={boxRef}
          rows={1}
          value={text}
          maxLength={WHATSAPP_CHAT_TEXT_MAX}
          placeholder="Type a message"
          {...autocomplete.aria}
          onChange={(event) => {
            setText(event.currentTarget.value);
            autocomplete.refresh(event.currentTarget, true);
          }}
          onClick={(event) => autocomplete.refresh(event.currentTarget)}
          onSelect={(event) => autocomplete.refresh(event.currentTarget)}
          onBlur={clearAutocomplete}
          onCompositionStart={autocomplete.onCompositionStart}
          onCompositionEnd={(event) =>
            autocomplete.onCompositionEnd(event.currentTarget)
          }
          onKeyDown={(event) => {
            if (autocomplete.onKeyDown(event)) return;
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            const sends = enterToSend
              ? !event.shiftKey
              : event.ctrlKey || event.metaKey;
            if (!sends) return;
            event.preventDefault();
            send();
          }}
          className="w-full resize-none border-0 bg-transparent py-2 text-[0.95rem] leading-6 text-(--text) outline-none placeholder:text-(--muted) supports-[-webkit-touch-callout:none]:text-base"
        />
      </label>
      <button
        type="button"
        onClick={send}
        disabled={!text.trim()}
        aria-label="Send"
        className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-50"
      >
        <PaperPlaneRight size={20} weight="fill" />
      </button>
    </div>
  );
}
