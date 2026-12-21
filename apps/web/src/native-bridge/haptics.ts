import { useBridgeController } from "@veolms/react-webview-bridge";
import { useCallback } from "react";
import type { HapticEffect } from "./native-bridge-contracts";

const PERFORM_CAPABILITY = "haptics:perform";

/**
 * Plays haptic feedback for a gesture the person made (a hold that opened
 * a menu, an item picked up, a swipe that armed its action), at the moment
 * the screen shows it.
 */
export type Haptic = (effect: HapticEffect, fallbackMs?: number) => boolean;

/**
 * Returns `haptic(effect, fallbackMs)`. Inside an app with the `haptics`
 * bridge it plays the phone's own feedback for `effect`; anywhere else (a
 * browser, an older app, the bridge still connecting) it vibrates for
 * `fallbackMs`, or plays nothing when that is left out. Never both. It
 * answers whether it handed the feedback on (to the app or the browser's
 * vibration), as `navigator.vibrate` does, so a caller can fall back
 * further. Neither says whether anything was felt.
 *
 * Unlike other native actions this does not `await nativeBridge.haptics...`:
 * that waits for the connection and answers `null` outside the app, too late
 * to choose the vibration. Support is read from the connected bridge when
 * the gesture happens, and the call is fire and forget. Reading the
 * controller instead of `useNativeBridge()` keeps the caller from rendering
 * again when the connection changes, and the function keeps its identity.
 */
export function useHaptics(): Haptic {
  const controller = useBridgeController();

  return useCallback(
    (effect: HapticEffect, fallbackMs?: number) => {
      const { bridge } = controller.getSnapshot();
      if (bridge?.$has(PERFORM_CAPABILITY)) {
        void bridge.haptics.perform(effect).catch((error: unknown) => {
          console.warn("[NativeBridge] haptics.perform() failed:", error);
        });
        return true;
      }
      if (fallbackMs === undefined || typeof navigator === "undefined") {
        return false;
      }
      try {
        return navigator.vibrate?.(fallbackMs) ?? false;
      } catch {
        return false;
      }
    },
    [controller],
  );
}
