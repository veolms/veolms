import { useRef } from "react";

import { useSidePanel } from "./SidePanel";

/**
 * For a form in a `SidePanel`: `done` closes it without asking about what
 * was typed, once that is saved; `allows` tells its `UnsavedPanelGuard` so.
 * With `onBack` the form took the place of something else in the panel, and
 * goes back to that instead.
 */
export function useSavedPanel(onBack?: () => void) {
  const { close, unsavedRef } = useSidePanel();
  const savedRef = useRef(false);
  return {
    allows: () => savedRef.current,
    cancel: onBack ?? close,
    done: () => {
      savedRef.current = true;
      unsavedRef.current = false;
      (onBack ?? close)();
    },
  };
}
