import { ClockCountdownIcon as ClockCountdown } from "@phosphor-icons/react/ClockCountdown";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useEffect, useRef, type RefObject } from "react";

import { getApiError } from "../../lib/api-error";
import { useBackDismiss } from "../../navigation/useBackDismiss";
import { chatIconButton } from "../ChatControls";
import { ScheduledEdit } from "./ScheduledEdit";
import { ScheduledRow } from "./ScheduledRow";
import { ScheduleNote } from "./ScheduleNote";
import { hideScheduleNote, setScheduleListOpen } from "./scheduleNote.store";
import type { AskBeforeLeaving } from "./UnsavedEditGuard";
import { useScheduledChanges, useScheduledItems } from "./useScheduled";

/**
 * `/scheduled`: every message that waits, of all chats together, the
 * soonest first; or one of them, open to change it.
 */
export function ScheduledPanel({
  viewerId,
  editing,
  askRef,
  onEdit,
  onLeaveEdit,
  onClose,
  onOpenChat,
}: {
  viewerId: string | null;
  /** The message that is open (its `key`); null shows the list. */
  editing: string | null;
  /** Set while the open message has changes that are not saved. */
  askRef: RefObject<AskBeforeLeaving>;
  onEdit: (id: string | null) => void;
  /** Back to the list, asking first when something is not saved. */
  onLeaveEdit: () => void;
  onClose: () => void;
  onOpenChat: (roomId: string) => void;
}) {
  const { items, limit, loading, error, retry } = useScheduledItems();
  const changes = useScheduledChanges(viewerId);
  const open = items.find((item) => item.key === editing);
  useBackDismiss({
    open: Boolean(open),
    onDismiss: () => {
      const asks = askRef.current !== null;
      onLeaveEdit();
      return !asks;
    },
  });

  const closeRef = useRef<HTMLButtonElement>(null);
  // Opened by a command, not a press: the keyboard goes on from here.
  useEffect(() => closeRef.current?.focus({ preventScroll: true }), []);

  // Back from a message: the keyboard goes on from its row.
  const lastOpen = useRef<string | null>(null);
  useEffect(() => {
    if (editing) lastOpen.current = editing;
    else if (lastOpen.current) {
      const row = document.getElementById(`scheduled-${lastOpen.current}`);
      (row ?? closeRef.current)?.focus({ preventScroll: true });
      lastOpen.current = null;
    }
  }, [editing]);

  // Its notes stand here while it is open; one from before goes.
  useEffect(() => {
    hideScheduleNote();
    setScheduleListOpen(true);
    return () => setScheduleListOpen(false);
  }, []);

  return (
    <div className="relative flex min-w-0 flex-1 flex-col">
      {open ? (
        <ScheduledEdit
          key={open.key}
          item={open}
          changes={changes}
          askRef={askRef}
          onDone={() => onEdit(null)}
          onBack={onLeaveEdit}
        />
      ) : (
        <aside
          aria-label="Scheduled messages"
          className="flex h-full min-h-0 w-full flex-col bg-(--chat-panel)"
        >
          <div className="flex h-16 shrink-0 items-center gap-3 border-0 border-b border-solid border-(--chat-line) px-3">
            <button
              ref={closeRef}
              type="button"
              className={chatIconButton}
              aria-label="Close"
              onClick={onClose}
            >
              <X size={24} weight="regular" />
            </button>
            <h2 className="m-0 text-[1.05rem] font-semibold text-(--text)">
              Scheduled
            </h2>
            {items.length > 0 && limit !== null ? (
              <span
                role="img"
                aria-label={`${items.length} waiting, ${limit} at most`}
                className="grid h-6.5 min-w-6.5 place-items-center rounded-full bg-[color-mix(in_srgb,var(--text)_12%,transparent)] px-2 text-[0.81rem] font-semibold text-(--text-secondary)"
              >
                {items.length} of {limit}
              </span>
            ) : null}
          </div>
          {limit !== null && items.length >= limit ? (
            <p className="m-0 shrink-0 border-0 border-b border-solid border-(--chat-line) px-5 py-2.5 text-[0.84rem] leading-4.75 text-(--text-secondary)">
              {items.length > limit
                ? `Only ${limit} can wait now. These still go out, a new one fits when fewer than ${limit} are left.`
                : "Send or delete one to schedule another."}
            </p>
          ) : null}
          {items.length > 0 ? (
            <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto px-2 pt-1.5 pb-6 [scrollbar-width:none]">
              {items.map((item) => (
                <ScheduledRow
                  key={item.key}
                  item={item}
                  changes={changes}
                  onEdit={() => onEdit(item.key)}
                  onOpenChat={() => onOpenChat(item.roomId)}
                />
              ))}
            </ul>
          ) : error ? (
            <div className="m-auto px-8 pb-15 text-center text-[0.9rem] leading-5.5 text-(--muted)">
              <p className="m-0">{getApiError(error).message}</p>
              <button
                type="button"
                onClick={retry}
                className="cursor-pointer border-0 bg-transparent font-semibold! text-(--accent-ink) underline"
              >
                Try again
              </button>
            </div>
          ) : loading ? (
            <span role="status" className="sr-only">
              Loading scheduled messages
            </span>
          ) : (
            <div className="m-auto px-8 pb-15 text-center text-[0.9rem] leading-5.5 text-(--muted)">
              <ClockCountdown
                size={40}
                weight="regular"
                aria-hidden="true"
                className="mx-auto mb-3.5 block opacity-80"
              />
              <b className="mb-1 block text-base text-(--text)">
                Nothing is waiting
              </b>
              Type{" "}
              <code className="rounded-md bg-(--accent-soft) px-1.5 py-0.5 text-[0.81rem] font-semibold text-(--text)">
                /schedule
              </code>{" "}
              in a chat to send a message later.
            </div>
          )}
        </aside>
      )}
      <ScheduleNote place="list" className="bottom-4" />
    </div>
  );
}
