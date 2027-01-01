import { useSyncExternalStore } from "react";

const QUERY = "(any-hover: hover), (any-pointer: fine)";

const subscribe = (onChange: () => void) => {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};

/** Whether anything that can point without touching is attached: a mouse, a trackpad, a pen. */
export function useHasMouse(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => true,
  );
}
