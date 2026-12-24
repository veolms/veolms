import type { WhatsAppChatMessage } from "@veolms/contracts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** This close to the end counts as being at it. */
const STICK_PX = 80;

export const messageKey = (message: WhatsAppChatMessage) =>
  message.clientId ?? message.id;

const bubbles = (box: HTMLElement) =>
  box.querySelectorAll<HTMLElement>("[data-message]");

/** How far below the box's top a bubble stands. */
const offsetIn = (box: HTMLElement, bubble: HTMLElement) =>
  bubble.getBoundingClientRect().top - box.getBoundingClientRect().top;

/**
 * Keeps a thread where the reader is: at the bottom as messages arrive if
 * they were there (else they are counted), and in place when older ones are
 * added above.
 */
export function useThreadScroll(messages: WhatsAppChatMessage[]) {
  const boxRef = useRef<HTMLDivElement>(null);
  const fromBottom = useRef(0);
  const seen = useRef<string>(undefined);
  /** The message at the top of the view, and where it stood. */
  const reading = useRef<{ key: string; offset: number }>(undefined);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(0);

  const toBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const box = boxRef.current;
    if (!box) return;
    fromBottom.current = 0;
    box.scrollTo({ top: box.scrollHeight, behavior });
  }, []);

  function onScroll() {
    const box = boxRef.current;
    if (!box) return;
    fromBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight;
    const top = [...bubbles(box)].find(
      (bubble) => offsetIn(box, bubble) + bubble.offsetHeight > 0,
    );
    reading.current = top && {
      key: top.dataset.message!,
      offset: offsetIn(box, top),
    };
    const next = fromBottom.current < STICK_PX;
    setAtBottom(next);
    if (next) setUnseen(0);
  }

  useLayoutEffect(() => {
    const box = boxRef.current;
    const newest = messages.at(-1);
    if (!box || !newest) return;
    const before = seen.current;
    seen.current = messageKey(newest);
    const added = messages.slice(
      messages.findLastIndex((message) => messageKey(message) === before) + 1,
    );
    const justSent = added.length > 0 && newest.status === "pending";
    if (!before || justSent || fromBottom.current < STICK_PX) {
      toBottom();
      return;
    }
    // Added above or dropped from the top: what is being read stays put.
    const place = reading.current;
    const bubble =
      place &&
      [...bubbles(box)].find((item) => item.dataset.message === place.key);
    if (bubble) box.scrollTop += offsetIn(box, bubble) - place.offset;
    fromBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight;
    const arrived = added.filter((m) => m.direction === "incoming").length;
    if (arrived) setUnseen((count) => count + arrived);
  }, [messages, toBottom]);

  // The keyboard opening or the box below growing keeps the end in view.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(() => {
      if (fromBottom.current < STICK_PX) toBottom();
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [toBottom]);

  return { boxRef, onScroll, atBottom, unseen, toBottom };
}
