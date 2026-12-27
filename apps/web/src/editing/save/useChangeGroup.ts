import { useEffect, useLayoutEffect, useState } from "react";
import { usePageSaveInternals } from "./PageSaveProvider";
import type { ChangeGroup } from "./types";

/**
 * Puts a part's changes on the page's Save while it is mounted; `null`
 * takes it off. The group is read again after every render, so Save
 * sends what is on screen now. Does nothing outside a `PageSaveProvider`.
 */
export function useChangeGroup(group: ChangeGroup | null): void {
  const internals = usePageSaveInternals();
  const [owner] = useState(() => ({}));

  useLayoutEffect(() => {
    if (internals && group) internals.setGroup(owner, group);
  });

  const id = group?.id ?? null;
  useEffect(() => {
    if (!internals || id === null) return undefined;
    return () => internals.dropGroup(owner, id);
  }, [id, internals, owner]);
}
