/**
 * For a "Clear filters" button that goes away with what it cleared: the
 * keyboard moves to the search box. Not after a tap or a click, which would
 * open a phone's keyboard.
 */
export function focusAfterClear(searchId: string) {
  if (document.activeElement?.matches(":focus-visible"))
    document.getElementById(searchId)?.focus();
}
