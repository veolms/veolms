import { useCallback } from "react";
import { useSearchParams } from "react-router";

import { withKeepScroll } from "../shell/applicationScroll";

/**
 * Which item of a list is open in its `SidePanel`, kept in the address
 * (`?person=…`), so that it can be shared, reloaded and closed with Back.
 * Stepping to the next one replaces the entry rather than adding to it.
 */
export function usePanelItem<Item>(
  param: string,
  items: readonly Item[],
  getId: (item: Item) => string,
) {
  const [searchParams, setSearchParams] = useSearchParams();
  const openId = searchParams.get(param);
  const index =
    openId === null ? -1 : items.findIndex((item) => getId(item) === openId);

  const select = useCallback(
    (id: string | null) =>
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (id === null) next.delete(param);
          else next.set(param, id);
          return next;
        },
        { replace: openId !== null, state: withKeepScroll(null) },
      ),
    [openId, param, setSearchParams],
  );
  const close = useCallback(() => select(null), [select]);
  const stepTo = (at: number) => {
    const item = items[at];
    if (item) select(getId(item));
  };

  return {
    /** The open item; none for one that is not in the list. */
    item: items[index],
    open: select,
    close,
    /** For `SidePanel`. */
    props: {
      itemId: index >= 0 ? openId : null,
      onClose: close,
      onReopen: select,
      step: {
        hasPrev: index > 0,
        hasNext: index >= 0 && index < items.length - 1,
        onPrev: () => stepTo(index - 1),
        onNext: () => stepTo(index + 1),
      },
    },
  };
}
