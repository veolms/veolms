import { useEffect, useState, type ComponentType } from "react";

import { useAuthStore } from "../store/auth.store";

/**
 * What a learner did without internet, taken up again once the page is
 * ready and quiet: it must not make the page open slower.
 */
export function WaitingActions() {
  const userId = useAuthStore((state) => state.user?.id);
  const [Notice, setNotice] = useState<ComponentType<{ userId: string }>>();

  useEffect(() => {
    if (!userId || Notice) return undefined;
    const load = () =>
      void import("./NotSentNotice").then(
        (module) => setNotice(() => module.default),
        // Without internet this part of the app may not load: the next visit.
        () => undefined,
      );
    if (typeof requestIdleCallback === "undefined") {
      const timer = setTimeout(load, 2_000);
      return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(load, { timeout: 5_000 });
    return () => cancelIdleCallback(idle);
  }, [userId, Notice]);

  return userId && Notice ? <Notice userId={userId} /> : null;
}
