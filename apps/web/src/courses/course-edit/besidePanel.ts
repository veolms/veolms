import { createContext, useContext, useEffect } from "react";

/** Set by the course editor's frame: something is open beside the editor. */
export const BesidePanelContext = createContext<
  ((open: boolean) => void) | null
>(null);

/** While `open`, the editor's own panel makes room for the one beside it. */
export function useBesidePanel(open: boolean) {
  const setBeside = useContext(BesidePanelContext);
  useEffect(() => {
    if (!open || !setBeside) return undefined;
    setBeside(true);
    return () => setBeside(false);
  }, [open, setBeside]);
}
