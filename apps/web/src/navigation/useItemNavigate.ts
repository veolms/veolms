import { useCallback } from "react";
import { useNavigate, type To } from "react-router";

import { withKeepScroll } from "../shell/applicationScroll";
import {
  afterItemClosed,
  closeItemStep,
  itemStepState,
} from "./useBackDismiss";

/**
 * Goes to a list's item or, closing it, to the list, for a page that keeps
 * the open item in its address. Opening adds a step for Back, moving on to
 * another item replaces it, and closing takes it away again.
 */
export function useItemNavigate() {
  const navigate = useNavigate();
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
      // Pressed while the last one closes: by then none is open.
      afterItemClosed((waited) => (move.open && !waited ? replace : push)());
    },
    [navigate],
  );
}
