import { useEffect, useRef } from "react";

import { isItemClosing } from "../navigation/useBackDismiss";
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
  const goneRef = useRef(false);
  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
    };
  }, []);
  return {
    allows: () => savedRef.current,
    cancel: onBack ?? close,
    /** A slow save ended after the panel moved on, or while a phone's sheet
     * slides away: nobody sees the form. */
    gone: () => goneRef.current || isItemClosing(),
    done: () => {
      // What is open by then is another item: it stays open.
      if (goneRef.current) return;
      savedRef.current = true;
      unsavedRef.current = false;
      (onBack ?? close)();
    },
  };
}
