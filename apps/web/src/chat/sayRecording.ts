import type { ChatTypingActivity } from "@veolms/contracts";
import { chatService } from "../services/chat";

/**
 * The "recording audio…" calls of each chat, one at a time and in the order
 * things happened. Sent side by side, a slow "recording" could arrive after
 * "stopped" and bring the microphone back. While one is on its way only the
 * newest waits, so an older "recording" never follows "stopped". The
 * recording itself waits for none of them.
 */
const sending = new Set<string>();
const waiting = new Map<string, ChatTypingActivity>();

export function sayRecording(
  roomId: string,
  activity: ChatTypingActivity,
): void {
  if (sending.has(roomId)) {
    waiting.set(roomId, activity);
    return;
  }
  sending.add(roomId);
  void chatService
    .typing(roomId, activity)
    .catch(() => {})
    .finally(() => {
      sending.delete(roomId);
      const next = waiting.get(roomId);
      if (!next) return;
      waiting.delete(roomId);
      sayRecording(roomId, next);
    });
}
