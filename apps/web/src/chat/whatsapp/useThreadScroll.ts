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

/**
 * Keeps a thread where the reader is: at the bottom as messages arrive if
 * they were there (else they are counted), and in place when older ones are
 * added above.
 */
export function useThreadScroll(messages: WhatsAppChatMessage[]) {
  const boxRef = useRef<HTMLDivElement>(null);
  const fromBottom = useRef(0);
  const seen = useRef<{ first?: string; last?: string }>({});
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
    const next = fromBottom.current < STICK_PX;
    setAtBottom(next);
    if (next) setUnseen(0);
  }

  useLayoutEffect(() => {
    const box = boxRef.current;
    const newest = messages.at(-1);
    if (!box || !newest) return;
    const before = seen.current;
    const first = messages[0]!.id;
    const last = newest.clientId ?? newest.id;
    seen.current = { first, last };
    const added = before.last !== last;
    const justSent = added && newest.status === "pending";
    if (!before.last || justSent || fromBottom.current < STICK_PX) {
      toBottom();
      return;
    }
    if (before.first !== first) {
      box.scrollTop = box.scrollHeight - box.clientHeight - fromBottom.current;
      return;
    }
    fromBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight;
    if (added && newest.direction === "incoming")
      setUnseen((count) => count + 1);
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
