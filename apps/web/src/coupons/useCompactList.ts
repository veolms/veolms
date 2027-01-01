import { useEffect, useState } from "react";

import { useNarrowColumn } from "../components/lesson-editor/useNarrowColumn";
import { useSidePanelVariant } from "../components/useSidePanelVariant";

/** Under this width of the list itself, not the window, all of it is as on a phone. */
const COMPACT_LIST_PX = 700;

const rootTextPx = () =>
  typeof document === "undefined"
    ? 16
    : parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

// Columns are in rem: with larger text they need that much more room.
const compactBelowPx = () => (COMPACT_LIST_PX / 16) * rootTextPx();

/**
 * Whether the page takes the phone's layout. While a filter menu is open it
 * stays as it is: the other layout has other buttons, and the menu would
 * close with what was just ticked in it.
 */
export function useCompactList() {
  const { ref, narrow } = useNarrowColumn(compactBelowPx);
  const phone = useSidePanelVariant() === "phone";
  const [filterBar, filterBarRef] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!filterBar) return undefined;
    const observer = new MutationObserver(() =>
      setMenuOpen(filterBar.querySelector("[aria-expanded=true]") !== null),
    );
    observer.observe(filterBar, {
      subtree: true,
      attributeFilter: ["aria-expanded"],
    });
    return () => observer.disconnect();
  }, [filterBar]);

  const fits = narrow || phone;
  const [compact, setCompact] = useState(fits);
  if (!menuOpen && compact !== fits) setCompact(fits);
  return { ref, filterBarRef, compact };
}
