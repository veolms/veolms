import { useCallback, useSyncExternalStore } from "react";

/**
 * A phone, whichever way it is held: worked by touch, and its shorter side
 * at most 500px. A tablet or a laptop is never that low. A layout that asks
 * for the width alone (`usePhoneLayout`, the player's phone controls) takes
 * a phone held sideways for a computer.
 */
const PHONE_QUERY =
  "(pointer: coarse) and (max-width: 500px), (pointer: coarse) and (max-height: 500px)";

function useMedia(text: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const query = window.matchMedia(text);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    [text],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(text).matches,
    () => false,
  );
}

export const usePhone = (): boolean => useMedia(PHONE_QUERY);

/** The screen is wider than it is high. */
export const useLandscape = (): boolean => useMedia("(orientation: landscape)");
