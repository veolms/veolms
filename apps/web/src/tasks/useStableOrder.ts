import { useRef } from "react";

/**
 * A changed task stays where it is: the list takes the server's order again
 * only when `key` (the filters and the order) changes. One that left and comes
 * back (Undo) returns to its place; a new one stands where the server has it.
 */
export function useStableOrder<Item extends { id: string }>(
  items: readonly Item[],
  key: string,
): Item[] {
  const kept = useRef<{ key: string; ids: string[] }>({ key, ids: [] });
  if (kept.current.key !== key) kept.current = { key, ids: [] };
  const ids = kept.current.ids;
  let after = -1;
  for (const item of items) {
    const at = ids.indexOf(item.id);
    if (at >= 0) after = at;
    else ids.splice((after += 1), 0, item.id);
  }
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
