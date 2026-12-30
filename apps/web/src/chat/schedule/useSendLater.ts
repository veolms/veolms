import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { getApiError } from "../../lib/api-error";
import {
  chatKeys,
  chatService,
  discardMessage,
  getScheduledUploads,
  useScheduledMessages,
  useScheduledUploads,
} from "../../services/chat";
import type { ChatScheduledListResponse } from "@veolms/contracts";
import { hideScheduleNote, showScheduleNote } from "./scheduleNote.store";
import { giveBack, type ScheduledDraft } from "./scheduleUndo";
import { firstChoice, rememberChosen, sendsText } from "./scheduleTime";

/** What a message box needs to send later: the window, the limit, Undo. */
export function useSendLater({
  enabled,
  onSeeAll,
}: {
  enabled: boolean;
  onSeeAll: () => void;
}) {
  const client = useQueryClient();
  const list = useScheduledMessages(enabled).data;
  const uploads = useScheduledUploads();
  /** The time in the open window; null while it is closed. */
  const [time, setTime] = useState<Date | null>(null);

  const limit = list?.limit ?? null;
  const waiting =
    (list?.messages.length ?? 0) +
    uploads.filter((one) => !one.schedule?.edit).length;
  const full = limit !== null && waiting >= limit;

  const close = useCallback(() => setTime(null), []);
  const open = useCallback((at?: Date) => {
    // The window opens where the last note stands.
    hideScheduleNote();
    setTime(at ?? firstChoice());
  }, []);

  /** Opens the window, or says that no more can wait. */
  function start() {
    if (!full) return open();
    showScheduleNote({
      icon: "clock",
      text:
        waiting > limit
          ? `Only ${limit} can wait, you have ${waiting}`
          : `All ${limit} are waiting already`,
      action: { label: "See them", run: onSeeAll },
    });
  }

  /** The message is on its way to the server: says so, with Undo. */
  function scheduled(
    message: { roomId: string; clientId: string },
    at: Date,
    draft: ScheduledDraft,
  ) {
    const { roomId, clientId } = message;
    rememberChosen(at);
    setTime(null);
    async function undo(openChat: (roomId: string) => void) {
      if (getScheduledUploads().some((one) => one.clientId === clientId)) {
        discardMessage(roomId, clientId);
      } else {
        try {
          const known = client.getQueryData<ChatScheduledListResponse>(
            chatKeys.scheduled(),
          );
          const { messages } = known?.messages.some(
            (one) => one.clientId === clientId,
          )
            ? known
            : await chatService.listScheduled();
          const saved = messages.find((one) => one.clientId === clientId);
          if (!saved) {
            showScheduleNote({ icon: "check", text: "It was already sent" });
            return;
          }
          await chatService.deleteScheduled(saved.id);
        } catch (error) {
          showScheduleNote({ icon: "clock", text: getApiError(error).message });
          return;
        } finally {
          void client.invalidateQueries({ queryKey: chatKeys.scheduled() });
        }
      }
      giveBack(roomId, draft, at);
      openChat(roomId);
    }
    showScheduleNote({
      icon: "clock",
      text: sendsText(at),
      upload: { clientId },
      action: { label: "Undo", run: (openChat) => void undo(openChat) },
    });
  }

  return {
    enabled,
    /** The time in the window, which is open while there is one. */
    time: enabled ? time : null,
    setTime,
    limit: full ? limit : null,
    start,
    open,
    close,
    scheduled,
  };
}
