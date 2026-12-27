import { useEffect, useState } from "react";

import { useAuthStore } from "../store/auth.store";

/**
 * What is filled in for a new meeting or workshop. Closing the panel or a
 * reload keeps it, in this tab and for this person; `drop` empties it.
 */
export function useKeptForm<Values extends object>(
  name: string,
  empty: () => Values,
) {
  const viewerId = useAuthStore((state) => state.user?.id);
  const key = `veolms-live-form:${name}:${viewerId ?? ""}`;
  const [values, setValues] = useState<Values>(() => {
    try {
      return {
        ...empty(),
        ...(JSON.parse(sessionStorage.getItem(key) ?? "{}") as Partial<Values>),
      };
    } catch {
      return empty();
    }
  });
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!touched) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(values));
    } catch {
      // A full or closed storage: the form still works until a reload.
    }
  }, [key, touched, values]);
  return {
    values,
    set: (change: Partial<Values>) => {
      setTouched(true);
      setValues((current) => ({ ...current, ...change }));
    },
    drop: () => {
      setTouched(false);
      setValues(empty());
      try {
        sessionStorage.removeItem(key);
      } catch {
        // Nothing was kept.
      }
    },
  };
}
