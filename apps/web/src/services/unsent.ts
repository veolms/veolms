import { useEffect, useState } from "react";
import { countOutgoing } from "../lib/chatOutboxDb";
import { countUnsent } from "../lib/keptQuizzesDb";
import { useAuthStore } from "../store/auth.store";

/** How many things done here the server does not have; read while `enabled`. */
export function useUnsentCount(enabled = true): number {
  const userId = useAuthStore((state) => state.user?.id);
  const [unsent, setUnsent] = useState(0);
  useEffect(() => {
    if (!enabled || !userId) return undefined;
    let closed = false;
    void Promise.all([countUnsent(userId), countOutgoing(userId)]).then(
      ([actions, messages]) => {
        if (!closed) setUnsent(actions + messages);
      },
    );
    return () => {
      closed = true;
    };
  }, [enabled, userId]);
  return unsent;
}
