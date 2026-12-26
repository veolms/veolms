import { useCallback, useEffect } from "react";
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
  /** Items that stay open though the list no longer shows them (a filter). */
  others: readonly Item[] = [],
  /** Loads more of the list; given while there is more to load. */
  loadMore?: () => void,
) {
  const [searchParams, setSearchParams] = useSearchParams();
  const openId = searchParams.get(param);
  const index =
    openId === null ? -1 : items.findIndex((item) => getId(item) === openId);

  const item = items[index] ?? others.find((other) => getId(other) === openId);

  // A saved or reloaded address can name one further down than is loaded.
  const missing = openId !== null && !item;
  useEffect(() => {
    if (missing) loadMore?.();
  }, [missing, loadMore]);

  const select = useCallback(
    (id: string | null, also: Record<string, string | null> = {}) =>
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries({ ...also, [param]: id })) {
            if (value === null) next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: openId !== null, state: withKeepScroll(null) },
      ),
    [openId, param, setSearchParams],
  );
  const close = useCallback(() => select(null), [select]);
  const stepTo = (at: number) => {
    const next = items[at];
    if (next) select(getId(next));
  };

  return {
    /** The open item; none for one that is not in the list. */
    item,
    open: select,
    close,
    /** For `SidePanel`. */
    props: {
      itemId: item ? openId : null,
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
