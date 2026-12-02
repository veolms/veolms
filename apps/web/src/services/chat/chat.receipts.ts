import { chatService } from "./chat.service";

/**
 * Read and delivered positions, sent in one request about once a second
 * (CHAT_ROOM_PLAN §14.5): scrolling through a busy group never becomes a
 * request per message. Positions only move forward.
 */

/** Short: blue ticks follow reading within a second or two (WhatsApp). */
const FLUSH_MS = 800;

const pending = new Map<string, { readSeq: number; deliveredSeq: number }>();

/**
 * What the server was last told, and when. A chat at its bottom reports the
 * same position at every scroll; it is sent again only now and then, in
 * case the server did not keep it.
 */
const sent = new Map<
  string,
  { readSeq: number; deliveredSeq: number; at: number }
>();
const SEND_AGAIN_MS = 60_000;

/** Another account reads now (or the same one again). */
export function forgetSentReceipts() {
  sent.clear();
}
let timer: ReturnType<typeof setTimeout> | undefined;

function schedule() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    void flushReceipts();
  }, FLUSH_MS);
}

export async function flushReceipts() {
  if (pending.size === 0) return;
  const receipts = [...pending.entries()].slice(0, 50).map(([roomId, r]) => ({
    roomId,
    ...(r.readSeq > 0 ? { readSeq: r.readSeq } : {}),
    ...(r.deliveredSeq > 0 ? { deliveredSeq: r.deliveredSeq } : {}),
  }));
  for (const r of receipts) {
    pending.delete(r.roomId);
    sent.set(r.roomId, {
      readSeq: r.readSeq ?? 0,
      deliveredSeq: r.deliveredSeq ?? 0,
      at: Date.now(),
    });
  }
  try {
    await chatService.receipts(receipts);
  } catch {
    for (const r of receipts) sent.delete(r.roomId);
    // Lost positions come back with the next one; counts stay a little high.
  }
  if (pending.size > 0) schedule();
}

export function queueReceipt(
  roomId: string,
  receipt: { readSeq?: number; deliveredSeq?: number },
) {
  const told = sent.get(roomId);
  if (
    told &&
    Date.now() - told.at < SEND_AGAIN_MS &&
    !pending.has(roomId) &&
    (receipt.readSeq ?? 0) <= told.readSeq &&
    (receipt.deliveredSeq ?? 0) <= told.deliveredSeq
  ) {
    return;
  }
  const current = pending.get(roomId) ?? { readSeq: 0, deliveredSeq: 0 };
  current.readSeq = Math.max(current.readSeq, receipt.readSeq ?? 0);
  current.deliveredSeq = Math.max(
    current.deliveredSeq,
    receipt.deliveredSeq ?? 0,
    current.readSeq,
  );
  pending.set(roomId, current);
  schedule();
}

if (typeof window !== "undefined") {
  // Leaving the page: send what is waiting.
  window.addEventListener("pagehide", () => void flushReceipts());
}
