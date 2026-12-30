import { useEffect, useReducer, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

/**
 * Links a lazy chunk's stylesheets from the document so prerendered markup is
 * styled at first paint (see routeChunkPreloads.ts).
 *
 * The in-place links belong to the page that renders them. Vite's chunk
 * loader, however, saw them once and never adds those stylesheets again, so
 * another page that shares one (Discussions shares the home's) would then
 * load without it. After hydration each stylesheet therefore gets a copy in
 * <head> that outlives the page, the same place and lifetime the chunk
 * loader would have given it.
 *
 * Once the copies have loaded, the in-place links go. While a stylesheet is
 * linked inside the page, Chrome answers every stylesheet that arrives later
 * (a panel's, Google's sign-in) by styling and laying out the whole page
 * again: 0.4 to 1.6 s of standing still on a lesson page with a slow
 * processor, often in the middle of a scroll, against about 20 ms without
 * one (Chrome 159, 4 to 6 times slowed down, 2026-12-31).
 */
export function ChunkStylesheets({ hrefs }: { hrefs: readonly string[] }) {
  const [, lookAgain] = useReducer((count: number) => count + 1, 0);
  // False while hydrating, whose markup has the links in place. A page opened
  // later, with its stylesheets in <head> already, never links them.
  const copied = useSyncExternalStore(
    subscribeToNothing,
    () => hrefs.every(appliedFromHead),
    () => false,
  );

  useEffect(() => {
    let left = false;
    const copies: HTMLLinkElement[] = [];
    const loaded: Promise<boolean>[] = [];
    for (const href of hrefs) {
      if (appliedFromHead(href)) continue;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      // Loaded but not applied, so that the copies coming and the in-place
      // links going restyle the page once, not twice.
      link.media = "not all";
      link.href = href;
      loaded.push(
        new Promise((resolve) => {
          link.onload = () => resolve(true);
          link.onerror = () => {
            // Out again, so that the next visit asks for it once more.
            link.remove();
            resolve(false);
          };
        }),
      );
      copies.push(link);
      document.head.append(link);
    }
    if (!copies.length) return undefined;
    void Promise.all(loaded).then((results) => {
      // One that failed leaves the page as it is, with its links in place.
      if (left || results.includes(false)) return;
      for (const link of copies) link.removeAttribute("media");
      flushSync(lookAgain);
    });
    return () => {
      left = true;
      // The in-place links go with the page, so the copies take over now.
      for (const link of copies) link.removeAttribute("media");
    };
  }, [hrefs]);

  if (copied) return null;
  // Deliberately plain in-place links (no `precedence`): React would hoist
  // those above the global stylesheets and flip the cascade.
  return hrefs.map((href) => <link key={href} rel="stylesheet" href={href} />);
}

const subscribeToNothing = () => () => {};

/**
 * Not one that is linked but switched off (see routeStylesheetPrimer.ts), nor
 * one that has not loaded, or failed to: those have no `sheet`.
 */
function appliedFromHead(href: string): boolean {
  return [
    ...document.head.querySelectorAll<HTMLLinkElement>(
      'link[rel="stylesheet"]',
    ),
  ].some(
    (link) =>
      link.getAttribute("href") === href &&
      link.media !== "not all" &&
      link.sheet !== null,
  );
}
