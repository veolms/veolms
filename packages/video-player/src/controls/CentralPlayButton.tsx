import { usePlayerController } from "../react/context";
import { usePlayerState } from "../react/usePlayerState";
import { usePlayerTheme } from "../themes/PlayerThemeContext";
import { usePlayerMobileInteraction } from "../react/PlayerInteractionMode";
import { useTapToPlay } from "./TapToPlayPrompt";

export function CentralPlayButton() {
  const controller = usePlayerController();
  const mobileInteraction = usePlayerMobileInteraction();
  const { controlsVisible, paused } = usePlayerState(
    ({ media, ui }) => ({
      controlsVisible: ui.controlsVisible,
      paused: media.paused || media.ended,
    }),
    (left, right) =>
      left.controlsVisible === right.controlsVisible &&
      left.paused === right.paused,
  );
  const tapToPlay = useTapToPlay();
  const { icons } = usePlayerTheme();
  const Icon = paused ? icons.play : icons.pause;

  // The prompt stands in the same place and plays too.
  if (tapToPlay) return null;

  return (
    <button
      type="button"
      aria-label={paused ? "Play video" : "Pause video"}
      data-player-control=""
      className={`absolute inset-0 z-10 m-auto size-16 place-items-center self-center rounded-full bg-(--video-player-control-surface) text-(--video-player-control-text) shadow-(--video-player-control-shadow) transition-[opacity,transform] duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--video-player-control-text) motion-reduce:transition-none ${
        mobileInteraction ? "grid" : "hidden"
      } ${
        controlsVisible && paused
          ? "opacity-100"
          : "pointer-events-none scale-90 opacity-0"
      }`}
      onClick={() => void controller.togglePlayback().catch(() => undefined)}
    >
      <Icon size={31} active />
    </button>
  );
}
