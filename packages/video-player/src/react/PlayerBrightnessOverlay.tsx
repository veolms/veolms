import { usePlayerState } from "./usePlayerState";
import { MAX_PLAYER_BRIGHTNESS } from "./playerState";

const MAX_BRIGHTNESS_SCRIM_OPACITY = 0.85;

/**
 * Software brightness scrim rendered strictly above the video surface (`z-0`)
 * and below subtitles (`z-[5]`), controls, and HUD (`z-30`) so hardware/DRM
 * video layers never need CSS filters and UI chrome stays crisp.
 */
export function PlayerBrightnessOverlay() {
  const brightness = usePlayerState(({ ui }) => ui.brightness);
  // Inside the app the screen itself dims: a scrim too would dim twice.
  const systemBrightness = usePlayerState(({ ui }) => ui.systemBrightness);
  if (systemBrightness) return null;
  if (brightness >= MAX_PLAYER_BRIGHTNESS - 0.001) return null;

  const dimOpacity = Math.max(
    0,
    Math.min(
      MAX_BRIGHTNESS_SCRIM_OPACITY,
      (MAX_PLAYER_BRIGHTNESS - brightness) * MAX_BRIGHTNESS_SCRIM_OPACITY,
    ),
  );
  if (dimOpacity <= 0) return null;

  return (
    <div
      aria-hidden="true"
      data-player-brightness-overlay=""
      className="pointer-events-none absolute inset-0 z-[2] bg-black"
      style={{ opacity: dimOpacity }}
    />
  );
}
