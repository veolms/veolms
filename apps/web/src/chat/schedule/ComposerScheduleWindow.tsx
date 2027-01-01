import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

import { cn } from "../../lib/utils";
import { useBackDismiss } from "../../navigation/useBackDismiss";
import { RAISED, RISES } from "./scheduleStyles";
import {
  SCHEDULE_TITLE,
  ScheduleWindow,
  type ScheduleWindowHandle,
} from "./ScheduleWindow";

/** Between the window and the top of the chat. */
const ROOM_ABOVE = 16;
/** A press on these is part of writing the message: the window stays. */
const PART_OF_IT =
  "[data-chat-composer], [data-chat-media-slot], [data-schedule-note], [data-slot='dropdown-menu-portal']";

/**
 * The window over the message box (or over the caption of the send screen):
 * in line with the box, and never higher than the chat.
 */
export function ComposerScheduleWindow({
  value,
  onChange,
  onSave,
  onClose,
  windowRef,
  textareaRef,
  escapeTaken,
}: {
  value: Date;
  onChange: (value: Date) => void;
  onSave: (value: Date) => void;
  onClose: () => void;
  windowRef: RefObject<ScheduleWindowHandle | null>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  escapeTaken: boolean;
}) {
  useBackDismiss({ open: true, onDismiss: onClose });
  const rootRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left?: number; maxHeight?: number }>({});

  useLayoutEffect(() => {
    const seat = () => {
      const root = rootRef.current;
      const host = root?.offsetParent;
      if (!root || !host) return;
      const phone = window.matchMedia("(max-width: 640px)").matches;
      // Not from the ref: a box that opens with this window has none yet.
      const box = host.querySelector("textarea")?.closest("label");
      const top = phone
        ? (window.visualViewport?.offsetTop ?? 0)
        : (root.closest("section")?.getBoundingClientRect().top ?? 0);
      const free = host.getBoundingClientRect().top - top - ROOM_ABOVE;
      const needs = root.scrollHeight;
      // A phone's keyboard and the window together: the keyboard goes.
      if (
        needs > free &&
        document.activeElement === textareaRef.current &&
        window.matchMedia("(pointer: coarse)").matches
      ) {
        textareaRef.current?.blur();
      }
      setPlace({
        ...(phone || !box ? {} : { left: box.offsetLeft }),
        ...(needs > free ? { maxHeight: Math.max(160, free) } : {}),
      });
    };
    seat();
    window.addEventListener("resize", seat);
    window.visualViewport?.addEventListener("resize", seat);
    return () => {
      window.removeEventListener("resize", seat);
      window.visualViewport?.removeEventListener("resize", seat);
    };
  }, [textareaRef]);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onPress = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest(PART_OF_IT))
        closeRef.current();
    };
    document.addEventListener("pointerdown", onPress, true);
    return () => document.removeEventListener("pointerdown", onPress, true);
  }, []);

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={SCHEDULE_TITLE}
      style={place}
      className={cn(
        RAISED,
        RISES,
        "absolute bottom-[calc(100%+8px)] left-3 z-45 w-84 max-w-[calc(100%-24px)] overflow-x-hidden overflow-y-auto rounded-[14px] shadow-[0_18px_48px_rgb(0_0_0/0.35)] max-[640px]:right-3 max-[640px]:w-auto",
      )}
    >
      <ScheduleWindow
        ref={windowRef}
        value={value}
        onChange={onChange}
        saveLabel="Schedule"
        onSave={onSave}
        onClose={onClose}
        escapeTaken={escapeTaken}
      />
    </div>
  );
}
