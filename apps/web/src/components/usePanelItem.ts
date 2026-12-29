import { useCallback, useEffect } from "react";
import { useSearchParams } from "react-router";

import { useReturnAddress } from "../routing/sectionReturn";
import { useItemNavigate } from "../navigation/useItemNavigate";
import { fullId, isUuid, shortId } from "./addressIds";

/**
 * Which item of a list is open in its `SidePanel`, kept in the address
 * (`?person=…`), so that it can be shared, reloaded and closed with Back.
 * Stepping to the next one replaces the entry; closing takes it away again.
 * The id is written short (`shortId`); the long one is read as well.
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
  const [searchParams] = useSearchParams();
  const navigateItem = useItemNavigate();
  const named = searchParams.get(param);
  const openId = named && fullId(named);
  // An id alone is brought back: "new" and the like start a form.
  useReturnAddress({ [param]: openId && isUuid(openId) ? named : null });
  const index =
    openId === null ? -1 : items.findIndex((item) => getId(item) === openId);

  const item = items[index] ?? others.find((other) => getId(other) === openId);

  // A saved or reloaded address can name one further down than is loaded.
  const missing = openId !== null && !item;
  useEffect(() => {
    if (missing) loadMore?.();
  }, [missing, loadMore]);

  const select = useCallback(
    (id: string | null, also: Record<string, string | null> = {}) => {
      // The bar, not the last render, which may miss a filter just set.
      const next = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries({ ...also, [param]: id })) {
        if (value === null) next.delete(key);
        // Orders reads `order` itself, at the same address, long only.
        else next.set(key, key === "order" ? value : shortId(value));
      }
      navigateItem(`?${next}`, {
        open: openId !== null,
        closes: id === null,
        own: [param, ...Object.keys(also)],
      });
    },
    [openId, param, navigateItem],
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
