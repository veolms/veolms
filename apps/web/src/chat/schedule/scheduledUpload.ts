import type { OutgoingMessage } from "../../services/chat";

/** How far the files of a message for later are, 0 to 100. */
export function uploadPercent(message: OutgoingMessage): number {
  const bytes = message.files.reduce((sum, file) => sum + file.file.size, 0);
  if (bytes === 0) return 100;
  const up = message.files.reduce(
    (sum, file) => sum + file.file.size * file.progress,
    0,
  );
  return Math.min(100, Math.round((up / bytes) * 100));
}

export function uploadText(message: OutgoingMessage, keepOpen = false): string {
  const end = keepOpen ? ", keep ProCodrr open" : "";
  if (message.status === "waiting") return `Waiting for connection${end}`;
  if (message.files.length === 0) return `Saving${end}`;
  // A video is made smaller before it goes up, as for any message.
  const preparing = message.files.find((file) => file.preparing !== undefined);
  return preparing
    ? `Preparing ${Math.round((preparing.preparing ?? 0) * 100)}%${end}`
    : `Uploading ${uploadPercent(message)}%${end}`;
}
