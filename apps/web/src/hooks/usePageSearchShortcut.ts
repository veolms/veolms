import { useEffect } from "react";

/**
 * "Clear" goes with what it cleared: pressed with a key, the keyboard goes on
 * in the search. Not after a tap, where a phone would open its keyboard.
 */
export function searchAfterClear() {
  if (document.activeElement?.matches("button:focus-visible"))
    document
      .querySelector<HTMLElement>("[data-search-shortcut-target]")
      ?.focus({ preventScroll: true });
}

/**
 * Focuses a page's own search box on "/" or Ctrl/Cmd+K, unless something is
 * being typed into. The shell's shortcut (`useGlobalSearchShortcut`) takes
 * Ctrl+K and Cmd+K first when it finds a search box to focus; this adds "/"
 * and answers both modifiers when it does not.
 */
export function usePageSearchShortcut(searchInputId: string) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const activeTag = (document.activeElement?.tagName || "").toLowerCase();
      const isInput =
        activeTag === "input" ||
        activeTag === "textarea" ||
        (document.activeElement as HTMLElement)?.isContentEditable;

      if (
        !isInput &&
        (event.key === "/" ||
          ((event.metaKey || event.ctrlKey) && event.key === "k"))
      ) {
        event.preventDefault();
        document.getElementById(searchInputId)?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [searchInputId]);
}
