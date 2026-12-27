import { useEffect, useState } from "react";

import { useAuthStore } from "../store/auth.store";

/**
 * What is filled in, kept in this tab for this person; `drop` empties it. A
 * new meeting or workshop is kept when the panel closes too; with
 * `untilClosed` (a change to something that is there) only over a reload.
 */
export function useKeptForm<Values extends object>(
  name: string,
  empty: () => Values,
  { untilClosed = false }: { untilClosed?: boolean } = {},
) {
  const viewerId = useAuthStore((state) => state.user?.id);
  const key = `veolms-live-form:${name}:${viewerId ?? ""}`;
  const [start] = useState(() => {
    try {
      const kept = sessionStorage.getItem(key);
      if (kept)
        return {
          kept: true,
          values: { ...empty(), ...(JSON.parse(kept) as Partial<Values>) },
        };
    } catch {
      // Closed or broken storage: it starts afresh.
    }
    return { kept: false, values: empty() };
  });
  const [values, setValues] = useState<Values>(start.values);
  const [touched, setTouched] = useState(start.kept);
  useEffect(() => {
    if (!touched) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(values));
    } catch {
      // A full or closed storage: the form still works until a reload.
    }
  }, [key, touched, values]);
  const forget = () => {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Nothing was kept.
    }
  };
  useEffect(
    // A reload does not run this.
    () => (untilClosed ? forget : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, untilClosed],
  );
  return {
    values,
    set: (change: Partial<Values>) => {
      setTouched(true);
      setValues((current) => ({ ...current, ...change }));
    },
    drop: () => {
      setTouched(false);
      setValues(empty());
      forget();
    },
  };
}
