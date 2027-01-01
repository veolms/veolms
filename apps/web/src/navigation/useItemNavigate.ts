import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate, type To } from "react-router";

import { withKeepScroll } from "../shell/applicationScroll";
import {
  afterItemClosed,
  closeItemStep,
  getHistoryIndex,
  getItemStep,
  isItemClosing,
  itemStepState,
} from "./useBackDismiss";

/**
 * For the row that is drawn as open, where a second press closes the item:
 * just after closing the page still draws it so, and the press opens it.
 */
export const isItemStillOpen = (listPath: string) =>
  !isItemClosing() && window.location.pathname !== listPath;

/**
 * Goes to a list's item or, closing it, to the list, for a page that keeps
 * the open item in its address. Opening adds a step for Back, moving on to
 * another item replaces it, and closing takes it away again.
 */
export function useItemNavigate() {
  const navigate = useNavigate();
  const location = useLocation();
  /** The history entry of the page now on the screen. */
  const drawn = useRef({ key: "", index: -1 });
  /** Opens the next item once the list is drawn without the last one. */
  const openNext = useRef<(() => void) | null>(null);
  /** On another page by now: what still waited here is dropped. */
  const left = useRef(false);
  useLayoutEffect(() => {
    // The page can be drawn before the entry is made: the item knows its own.
    const step = getItemStep({ usr: location.state });
    const index = step?.index ?? getHistoryIndex();
    drawn.current = { key: location.key, index };
    const open = openNext.current;
    if (open)
      window.setTimeout(() => {
        // The page was left, or another item was pressed since.
        if (openNext.current !== open) return;
        openNext.current = null;
        open();
      }, 0);
  }, [location]);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      openNext.current = null;
    };
  }, []);
  return useCallback(
    (
      to: To,
      move: {
        /** An item is open now. */
        open: boolean;
        /** This closes it. */
        closes: boolean;
        /** The names in the address that go when the item does. */
        own?: readonly string[];
      },
    ) => {
      // The newest press counts.
      openNext.current = null;
      const replace = () =>
        void navigate(to, { replace: true, state: withKeepScroll(null) });
      if (move.closes) {
        closeItemStep(replace);
        return;
      }
      const push = () =>
        void navigate(to, {
          state: withKeepScroll(itemStepState(move.own ?? [])),
        });
      // Pressed while the last one closes, or after Back and before the page
      // has redrawn: none is open by then, whatever the page still shows.
      // A sheet's own entry has the page's key, so it is not counted as Back.
      // The first page of a tab has no key; the router calls it "default".
      const wentBack =
        (window.history.state?.key ?? "default") !== drawn.current.key &&
        getHistoryIndex() < drawn.current.index;
      const drawnThen = drawn.current.key;
      afterItemClosed((waited) => {
        if (left.current) return;
        if (!move.open) push();
        else if (!waited && !wentBack) replace();
        else if (drawn.current.key !== drawnThen) push();
        // Closed and opened in one go, a phone's sheet would stay away.
        else {
          openNext.current = push;
          // Never drawn again: the press still counts.
          window.setTimeout(() => {
            if (openNext.current !== push) return;
            openNext.current = null;
            push();
          }, 1000);
        }
      });
    },
    [navigate],
  );
}
