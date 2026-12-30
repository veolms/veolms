import { isLoaderUp } from "../core/playbackStall";
import { usePlayerController } from "../react/context";
import { useLoaderVisible } from "../react/loaderVisibility";
import { usePlayerState } from "../react/usePlayerState";
import { usePlayerTheme } from "../themes/PlayerThemeContext";

/**
 * Whether the player asks for a tap: the browser refused to start the video
 * by itself. Never together with an error, the loader or a timeline drag.
 */
export function useTapToPlay(): boolean {
  const controller = usePlayerController();
  const loaderVisible = useLoaderVisible(controller);
  const asked = usePlayerState(
    ({ media, ui }) =>
      media.playBlocked &&
      media.error === null &&
      !isLoaderUp(media) &&
      !ui.scrubbing,
  );
  return asked && !loaderVisible;
}

export interface TapToPlayPromptProps {
  /**
   * A small pill at the top, between the corner buttons of a small player.
   * Otherwise the whole picture is the button, under the controls.
   */
  compact?: boolean;
}

export function TapToPlayPrompt({ compact = false }: TapToPlayPromptProps) {
  const controller = usePlayerController();
  const { icons } = usePlayerTheme();
  if (!useTapToPlay()) return null;

  const play = () => {
    // The prompt goes once the video plays; the focus must not go with it.
    controller.focus();
    void controller.play().catch(() => undefined);
  };

  return (
    <div
      role="status"
      className={
        compact
          ? "absolute top-1 left-1/2 z-30 -translate-x-1/2 min-[641px]:top-2 min-[641px]:z-auto"
          : "absolute inset-0 z-20"
      }
      // Hidden with the player's other messages while its window moves.
      data-video-player-notice=""
    >
      {compact ? (
        <button
          type="button"
          className="flex h-9 cursor-pointer items-center rounded-full bg-black/62 px-3 text-xs font-semibold whitespace-nowrap text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
          onClick={play}
        >
          Tap to play
        </button>
      ) : (
        <button
          type="button"
          // The picture's button while it is up: swipes and zoom start on it.
          data-player-zoom-surface=""
          className="grid size-full cursor-pointer place-items-center rounded-[inherit] border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
          onClick={play}
        >
          <span className="flex items-center gap-2 rounded-(--video-player-control-radius) border border-(--video-player-control-border) bg-(--video-player-control-surface) px-5 py-3 text-base font-semibold text-(--video-player-control-text) shadow-(--video-player-control-shadow) backdrop-blur-sm">
            <icons.play size={24} active />
            Tap to play
          </span>
        </button>
      )}
    </div>
  );
}
