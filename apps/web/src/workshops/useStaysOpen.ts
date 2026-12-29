import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/**
 * Tells a save that has ended whether its form is still open. The form of a
 * page that was left stays on the screen until the next page's code is there,
 * but the address is the next page's already: opening what was saved would
 * take the person back.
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
  return () => page.current === window.location.pathname;
}
