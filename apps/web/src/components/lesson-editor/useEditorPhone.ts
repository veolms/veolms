import { useSyncExternalStore } from "react";

/** Tailwind's `sm` (640px): narrower than this is the phone layout. */
const PHONE_QUERY = "(max-width: 639.98px)";

const subscribe = (listener: () => void) => {
  const media = window.matchMedia(PHONE_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

/**
 * True on a phone (under 640px), where the Edit lesson page shows its
 * settings in a sheet from the bottom instead of a panel beside the work.
 * The same width as the `max-sm:` classes around it.
 */
export function useEditorPhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
}
