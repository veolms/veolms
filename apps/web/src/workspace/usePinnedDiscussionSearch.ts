import { useEffect, type RefObject } from "react";
import { getApplicationScrollElement } from "../shell/applicationScroll";

/**
 * How far from the top of the page's view the end of the header is when the
 * tabs' row, 23px under it, starts to slide beneath the pinned search.
 */
const TABS_REACH_SEARCH_PX = 24;

/** Brings the open tab out from under the search, if it is there. */
function showActiveTab(tablist: HTMLElement) {
  const tab = tablist.querySelector<HTMLElement>('[aria-selected="true"]');
  if (!tab) return;
  const visibleEnd =
    tablist.getBoundingClientRect().right -
    (parseFloat(getComputedStyle(tablist).paddingRight) || 0);
  const hidden = tab.getBoundingClientRect().right - visibleEnd;
  if (hidden > 0) tablist.scrollBy({ left: hidden, behavior: "smooth" });
}

/**
 * Marks the hub with `data-search-pinned` while the search is in the tabs'
 * row. An observer on the end of the header, so nothing runs while the page
 * scrolls, and an attribute rather than state, so the list does not render.
 */
export function usePinnedDiscussionSearch(
  hubRef: RefObject<HTMLElement | null>,
  headerEndRef: RefObject<HTMLElement | null>,
  tablistRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    const hub = hubRef.current;
    const headerEnd = headerEndRef.current;
    if (!hub || !headerEnd || typeof IntersectionObserver === "undefined")
      return undefined;

    let observer: IntersectionObserver | null = null;
    const observe = () => {
      observer?.disconnect();
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries.at(-1);
          if (!entry) return;
          const pinned =
            !entry.isIntersecting &&
            entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0);
          if (hub.hasAttribute("data-search-pinned") === pinned) return;
          hub.toggleAttribute("data-search-pinned", pinned);
          if (pinned && tablistRef.current) showActiveTab(tablistRef.current);
        },
        {
          root: getApplicationScrollElement(),
          rootMargin: `-${TABS_REACH_SEARCH_PX}px 0px 0px 0px`,
        },
      );
      observer.observe(headerEnd);
    };
    observe();
    // The page itself scrolls on a phone, the main panel on wider screens.
    const wide = window.matchMedia("(min-width: 641px)");
    wide.addEventListener("change", observe);
    return () => {
      wide.removeEventListener("change", observe);
      observer?.disconnect();
    };
  }, [headerEndRef, hubRef, tablistRef]);
}
