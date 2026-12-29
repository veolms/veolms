import { useEffect, useState } from "react";

import { authStore, useAuthStore } from "../store/auth.store";

/**
 * What is filled in, kept in this tab for this person; `drop` empties it. A
 * new meeting or workshop is kept when the panel closes too; with
 * `untilClosed` (a change to something that is there) only over a reload and
 * the end of the sign-in.
 */
export function useKeptForm<Values extends object>(
  name: string,
  empty: () => Values,
  { untilClosed = false }: { untilClosed?: boolean } = {},
) {
  const viewerId = useAuthStore((state) => state.user?.id);
  // Whose it is stays: the sign-in can end, or change, while it is open.
  const [key] = useState(() => `veolms-live-form:${name}:${viewerId ?? ""}`);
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
  const keep = () => {
    try {
      sessionStorage.setItem(key, JSON.stringify(values));
    } catch {
      // A full or closed storage: the form still works until a reload.
    }
  };
  useEffect(() => {
    if (touched) keep();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, touched, values]);
  const forget = () => {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Nothing was kept.
    }
  };
  useEffect(
    // A reload does not run this. Closed because the sign-in ended, nobody
    // chose to leave: it waits for the same person.
    () => () => {
      if (untilClosed && key.endsWith(`:${authStore.getState().user?.id}`))
        forget();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, untilClosed],
  );
  return {
    values,
    set: (change: Partial<Values> | ((current: Values) => Partial<Values>)) => {
      setTouched(true);
      setValues((current) => ({
        ...current,
        ...(typeof change === "function" ? change(current) : change),
      }));
    },
    drop: () => {
      setTouched(false);
      setValues(empty());
      forget();
    },
    /** It is being sent: opened again meanwhile, the form is not filled with
     * it a second time. Call what comes back when the sending failed. */
    send: () => {
      forget();
      return () => {
        try {
          // A newer one was begun meanwhile.
          if (sessionStorage.getItem(key) !== null) return;
        } catch {
          return;
        }
        keep();
      };
    },
  };
}
