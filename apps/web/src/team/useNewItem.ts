import { useSearchParams } from "react-router";

import type { usePanelItem } from "../components/usePanelItem";

/** In the address in place of an item's id: one is being made. */
export const NEW_ITEM = "new";

/** What a tab's `SidePanel` takes when it also makes new items. */
export function useNewItem(
  param: string,
  allowed: boolean,
  panel: ReturnType<typeof usePanelItem>,
) {
  const [searchParams] = useSearchParams();
  const isNew = allowed && searchParams.get(param) === NEW_ITEM;
  return {
    isNew,
    props: isNew
      ? { ...panel.props, itemId: NEW_ITEM, step: undefined }
      : panel.props,
  };
}
