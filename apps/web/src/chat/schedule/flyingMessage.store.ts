import { useSyncExternalStore } from "react";

import type { OutgoingMessage } from "../../services/chat";

/** How long a scheduled message is seen in the chat before it is gone. */
export const FLIGHT_MS = 950;

let flying: OutgoingMessage | null = null;
const listeners = new Set<() => void>();
const show = (next: OutgoingMessage | null) => {
  flying = next;
  for (const listener of listeners) listener();
};

/**
 * Shows a message for later in its chat for a moment, as it will look, so
 * the sender sees that it left the box. Only a picture: nothing is sent.
 */
export function flyMessage(
  message: Pick<
    OutgoingMessage,
    "roomId" | "body" | "files" | "mentions" | "mentioned" | "mentionAll"
  >,
  sendAt: Date,
) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // Its time of day, on today's date: no new day starts under it.
  const time = new Date();
  time.setHours(sendAt.getHours(), sendAt.getMinutes());
  const one: OutgoingMessage = {
    ...message,
    files: message.files.map((file) => ({ ...file, progress: 1 })),
    clientId: crypto.randomUUID(),
    account: null,
    replyTo: null,
    status: "sending",
    error: null,
    createdAt: time.toISOString(),
    schedule: { sendAt: sendAt.toISOString() },
  };
  show(one);
  window.setTimeout(() => {
    if (flying === one) show(null);
  }, FLIGHT_MS);
}

export function useFlyingMessage(roomId: string): OutgoingMessage | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => (flying?.roomId === roomId ? flying : null),
    () => null,
  );
}
