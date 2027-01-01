import { useEffect, useState } from "react";
import { countOutgoing } from "../lib/chatOutboxDb";
import { countUnsent } from "../lib/keptQuizzesDb";
import { useAuthStore } from "../store/auth.store";

const LOOK_EVERY_MS = 3_000;

/** How many things done here the server does not have; read while `enabled`. */
export function useUnsentCount(enabled = true): number {
  const userId = useAuthStore((state) => state.user?.id);
  const [unsent, setUnsent] = useState(0);
  useEffect(() => {
    if (!enabled || !userId) return undefined;
    let closed = false;
    const look = () =>
      void Promise.all([countUnsent(userId), countOutgoing(userId)]).then(
        ([actions, messages]) => {
          if (!closed) setUnsent(actions + messages);
        },
      );
    look();
    // Sent meanwhile, perhaps by another tab.
    const every = window.setInterval(look, LOOK_EVERY_MS);
    return () => {
      closed = true;
      window.clearInterval(every);
    };
  }, [enabled, userId]);
  return unsent;
}
