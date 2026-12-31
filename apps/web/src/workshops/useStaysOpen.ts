import { useEffect, useRef, type MouseEvent } from "react";
import { useLocation } from "react-router";

/**
 * Tells a save that has ended whether its form is still open. The form of a
 * page that was left stays on the screen until the next page's code is there,
 * but the address is the next page's already: opening what was saved would
 * take the person back.
 *
 * `leaveCounts` goes on an element around the form's `UnsavedPanelGuard`: the
 * press on its "Leave" counts at once. The page changes a moment later, and a
 * save that ends in between would open what the person just left.
 */
export function useStaysOpen() {
  const { pathname } = useLocation();
  const page = useRef<string | null>(null);
  useEffect(() => {
    page.current = pathname;
    return () => {
      page.current = null;
    };
  }, [pathname]);
  return {
    staysOpen: () => page.current === window.location.pathname,
    leaveCounts: {
      className: "contents",
      onClickCapture: ({ target }: MouseEvent) => {
        if (
          target instanceof Element &&
          target.closest("button")?.textContent === "Leave"
        )
          page.current = null;
      },
    },
  };
}
