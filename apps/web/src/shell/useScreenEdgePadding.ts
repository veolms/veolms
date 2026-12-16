import { useSyncExternalStore } from "react";
import {
  readAppInsets,
  screenEdgePadding,
  subscribeAppInsets,
} from "./readAppInsets";

function insetsKey(): string {
  const { top, right, bottom, left } = readAppInsets();
  return `${top} ${right} ${bottom} ${left}`;
}

/**
 * `screenEdgePadding(base)` that follows the insets: a component using it
 * renders again when the phone is turned or a full screen ends, so a menu
 * opened afterwards keeps clear of the insets as they are now (the island on
 * its new side, not the old one). The plain number
 * where every inset is 0 (desktop), exactly as before.
 */
export function useScreenEdgePadding(base: number) {
  useAppInsetsKey();
  return screenEdgePadding(base);
}

/**
 * The screen's insets as one string ("top right bottom left"), for an effect
 * that places something against the screen's edges to list among its
 * dependencies: it changes only when the insets do (never on desktop), so the
 * effect runs again when the phone is turned, not on every resize.
 */
export function useAppInsetsKey(): string {
  return useSyncExternalStore(subscribeAppInsets, insetsKey, () => "0 0 0 0");
}
