import type { ChatMessage } from "@veolms/contracts";
import { useEffect, useState } from "react";

/** It has answered by then, or had nothing to say (a photo without words). */
const READS_MS = 20_000;

/**
 * Whether the agent is reading what you just sent: your message is the last
 * one of the chat, and new. Known here, so it shows at once, also after a
 * lost connection.
 */
export function useAgentReads(
  last: ChatMessage | undefined,
  viewerId: string | null,
): boolean {
  const [readUntil, setReadUntil] = useState<number | null>(null);
  const seq =
    last && last.sender?.id === viewerId && !last.deleted ? last.seq : null;
  const sentAt = last ? Date.parse(last.createdAt) : 0;
  useEffect(() => {
    if (seq === null) return;
    const left = Math.min(READS_MS, sentAt + READS_MS - Date.now());
    const timer = setTimeout(() => setReadUntil(seq), Math.max(0, left));
    return () => clearTimeout(timer);
  }, [seq, sentAt]);
  return seq !== null && readUntil !== seq;
}
