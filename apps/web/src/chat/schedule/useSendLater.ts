import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { getApiError } from "../../lib/api-error";
import {
  chatAccount,
  chatKeys,
  chatService,
  findScheduled,
  getScheduledUploads,
  takeBackUpload,
  useScheduledMessages,
  useScheduledUploads,
} from "../../services/chat";
import { chatDraftVoices } from "../../store/chatDraftVoices.store";
import { isRecordingVoice } from "../useVoiceRecorder";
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
  const onServer = list?.messages ?? [];
  const waiting =
    onServer.length +
    uploads.filter(
      (one) =>
        !one.schedule?.edit &&
        // The server has it already and this tab is about to hear so.
        !onServer.some((saved) => saved.clientId === one.clientId),
    ).length;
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
      const { voice } = draft;
      const settle =
        voice && !isRecordingVoice()
          ? chatDraftVoices.putBack(roomId, voice)
          : null;
      // A chat keeps one recording: the newer one is not thrown away.
      if (voice && !settle) {
        showScheduleNote({
          icon: "clock",
          text: "Send or delete the new recording first",
        });
        return;
      }
      const account = chatAccount();
      const stopped = await stopWaiting();
      await settle?.(stopped);
      // Signed out meanwhile: it is not the next person's.
      if (!stopped || chatAccount() !== account) return;
      giveBack(roomId, draft, at);
      openChat(roomId);
    }
    /** Whether it is not sent any more; a note says why it still is. */
    async function stopWaiting() {
      try {
        if (getScheduledUploads().some((one) => one.clientId === clientId)) {
          await takeBackUpload(client, roomId, clientId);
        } else {
          const saved = await findScheduled(client, clientId);
          if (!saved) {
            showScheduleNote({ icon: "check", text: "It was already sent" });
            return false;
          }
          await chatService.deleteScheduled(saved.id);
        }
        return true;
      } catch (error) {
        showScheduleNote({ icon: "clock", text: getApiError(error).message });
        return false;
      } finally {
        void client.invalidateQueries({ queryKey: chatKeys.scheduled() });
      }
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
