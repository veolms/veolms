import { useNativeBridge } from "@veolms/react-webview-bridge";
import type { PlayerSystemBrightness } from "@veolms/video-player";
import { useMemo } from "react";

const KEEP_SCREEN_ON_CAPABILITY = "screen:setKeepScreenOn";
const SET_BRIGHTNESS_CAPABILITY = "screen:setBrightness";
const GET_BRIGHTNESS_CAPABILITY = "screen:getBrightness";

function levelOf(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Optional player props that hand the screen to the native WebView host
 * when it has the `screen` bridge (Android, contract
 * `docs/SCREEN_BRIGHTNESS.md` in the app):
 *
 * - `onWakeLockChange`: keeps the screen on while a video plays.
 * - `systemBrightness`: the brightness swipe dims the app's window instead
 *   of drawing the player's scrim. The app changes it only while a video is
 *   fullscreen and gives the screen back to the system brightness on leaving
 *   fullscreen, on every page load and when the app leaves the screen.
 *
 * Both are left out in a browser, in an app without them and while the
 * bridge connects: the player then uses the browser's wake lock and its
 * scrim, as before.
 */
export function useNativeMediaScreenHandlers(): {
  onWakeLockChange?: (active: boolean) => void;
  systemBrightness?: PlayerSystemBrightness;
} {
  const { bridge } = useNativeBridge();
  const hasKeepScreenOn = Boolean(bridge?.$has(KEEP_SCREEN_ON_CAPABILITY));
  const hasBrightness = Boolean(
    bridge?.$has(SET_BRIGHTNESS_CAPABILITY) &&
    bridge.$has(GET_BRIGHTNESS_CAPABILITY),
  );

  return useMemo(() => {
    const handlers: {
      onWakeLockChange?: (active: boolean) => void;
      systemBrightness?: PlayerSystemBrightness;
    } = {};
    if (!bridge) return handlers;

    if (hasKeepScreenOn) {
      handlers.onWakeLockChange = (active: boolean) => {
        void bridge.screen.setKeepScreenOn(active).catch((error: unknown) => {
          console.warn(
            "[NativeBridge] screen.setKeepScreenOn() failed:",
            error,
          );
        });
      };
    }

    if (hasBrightness) {
      handlers.systemBrightness = {
        get: () => bridge.screen.getBrightness().then(levelOf),
        set: (brightness: number) =>
          bridge.screen.setBrightness(brightness).then(levelOf),
      };
    }

    return handlers;
  }, [bridge, hasKeepScreenOn, hasBrightness]);
}
