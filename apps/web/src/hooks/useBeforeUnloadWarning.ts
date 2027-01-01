import { useEffect } from "react";

import { holdPageReload } from "../lib/chunk-reload";

/**
 * Asks the browser to confirm reloading or closing the tab while `active`.
 * Browsers show their own generic message; custom text is not supported.
 * The app does not reload itself for a new build then either.
 */
export function useBeforeUnloadWarning(active: boolean): void {
  useEffect(() => {
    if (!active || typeof window === "undefined") return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      // Cancelling the event is the standard way to request the prompt.
      event.preventDefault();
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    const release = holdPageReload();
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      release();
    };
  }, [active]);
}
