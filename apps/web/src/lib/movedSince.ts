/**
 * Whether `element` has moved on the screen since this was called; for menus
 * that close when the page scrolls. A scroll alone does not say so: the one
 * from just before the press is told only after the menu has opened, and other
 * boxes scroll too. A pressed button that shrinks a little has not moved.
 */
export function movedSince(element: Element | null): () => boolean {
  const before = element?.getBoundingClientRect();
  return () => {
    const now = element?.getBoundingClientRect();
    if (!before || !now || !element?.isConnected) return true;
    return Math.hypot(now.left - before.left, now.top - before.top) > 3;
  };
}
