import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useCurrentUser } from "../../services/auth";
import { pendingSubmitIds } from "./deviceStore";

const ToastNotification = lazy(() =>
  import("../../ToastNotification").then((module) => ({
    default: module.ToastNotification,
  })),
);

/** The question on screen, and a paused request, go first. */
const FIRST_LOOK_MS = 5_000;
const LOOK_EVERY_MS = 60_000;

/**
 * Sends answers that could not reach the server earlier, whatever page the
 * learner is on now. Mounted once, for the whole app.
 */
export function KeptSubmits() {
  const queryClient = useQueryClient();
  const userId = useCurrentUser().data?.id;
  const userRef = useRef(userId);
  userRef.current = userId;
  const [lost, setLost] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return undefined;
    const look = () => {
      if (!navigator.onLine || pendingSubmitIds(userId).length === 0) return;
      // Loaded only when there is something to send: every page starts this.
      void import("../../services/coding-practice")
        .then(({ sendKeptSubmits }) =>
          sendKeptSubmits(
            queryClient,
            userId,
            () => userRef.current === userId,
            setLost,
          ),
        )
        .catch(() => {});
    };
    let soon = window.setTimeout(look, FIRST_LOOK_MS);
    const onOnline = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(look, FIRST_LOOK_MS);
    };
    const every = window.setInterval(look, LOOK_EVERY_MS);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearTimeout(soon);
      window.clearInterval(every);
      window.removeEventListener("online", onOnline);
    };
  }, [queryClient, userId]);

  return lost ? (
    <Suspense fallback={null}>
      <ToastNotification
        message={{ message: lost, type: "warning" }}
        duration={12_000}
        onDismiss={() => setLost(null)}
      />
    </Suspense>
  ) : null;
}
