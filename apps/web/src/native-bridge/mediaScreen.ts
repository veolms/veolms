import { useNativeBridge } from "@veolms/react-webview-bridge";
import {
  MAX_PLAYER_BRIGHTNESS,
  MIN_PLAYER_BRIGHTNESS,
} from "@veolms/video-player";
import { useMemo } from "react";

interface OptionalScreenBridge {
  $has(path?: string): boolean;
  screen?: {
    setKeepScreenOn?: (keepOn: boolean) => Promise<void>;
    setBrightness?: (brightness: number) => Promise<void>;
  };
}

const KEEP_SCREEN_ON_CAPABILITY = "screen:setKeepScreenOn";
const SCREEN_BRIGHTNESS_CAPABILITY = "screen:setBrightness";

/**
 * Returns optional player callbacks forwarding wake-lock and brightness state
 * to the native WebView host when those capabilities exist at runtime.
 */
export function useNativeMediaScreenHandlers(): {
  onWakeLockChange?: (active: boolean) => void;
  onBrightnessChange?: (brightness: number) => void;
} {
  const { bridge } = useNativeBridge();
  const screenBridge = bridge as unknown as OptionalScreenBridge | null;
  const hasKeepScreenOn = Boolean(
    screenBridge?.$has(KEEP_SCREEN_ON_CAPABILITY),
  );
  const hasBrightness = Boolean(
    screenBridge?.$has(SCREEN_BRIGHTNESS_CAPABILITY),
  );

  return useMemo(() => {
    const handlers: {
      onWakeLockChange?: (active: boolean) => void;
      onBrightnessChange?: (brightness: number) => void;
    } = {};

    const setKeepScreenOn = screenBridge?.screen?.setKeepScreenOn;
    if (hasKeepScreenOn && setKeepScreenOn) {
      handlers.onWakeLockChange = (active: boolean) => {
        void setKeepScreenOn(active).catch((error: unknown) => {
          console.warn(
            "[NativeBridge] screen.setKeepScreenOn() failed:",
            error,
          );
        });
      };
    }

    const setBrightness = screenBridge?.screen?.setBrightness;
    if (hasBrightness && setBrightness) {
      handlers.onBrightnessChange = (brightness: number) => {
        const clamped = Math.min(
          MAX_PLAYER_BRIGHTNESS,
          Math.max(MIN_PLAYER_BRIGHTNESS, brightness),
        );
        void setBrightness(clamped).catch((error: unknown) => {
          console.warn("[NativeBridge] screen.setBrightness() failed:", error);
        });
      };
    }

    return handlers;
  }, [screenBridge, hasKeepScreenOn, hasBrightness]);
}
