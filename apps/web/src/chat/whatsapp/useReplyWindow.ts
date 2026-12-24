import { useEffect, useReducer } from "react";

const MINUTE = 60_000;

/**
 * How long we may still write freely; 0 once it has closed. Ticks each
 * minute and at the moment it closes.
 */
export function useReplyWindow(replyUntil: string | null): number {
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const left = replyUntil
    ? Math.max(0, Date.parse(replyUntil) - Date.now())
    : 0;
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(tick, left % MINUTE || MINUTE);
    return () => clearTimeout(timer);
  });
  return left;
}
