import { useCallback } from "react";
import { useSearchParams } from "react-router";

/** A list's filters, kept in the address so Back returns to them. */
export function useAddressFilters<Key extends string>(keys: readonly Key[]) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(
    keys.map((key) => [key, params.get(key) ?? ""]),
  ) as Record<Key, string>;
  const set = useCallback(
    (changes: Partial<Record<Key, string>>) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(changes)) {
            if (value) next.set(key, value as string);
            else next.delete(key);
          }
          return next;
        },
        { replace: true, preventScrollReset: true },
      ),
    [setParams],
  );
  return [values, set] as const;
}
