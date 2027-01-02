import { SpriteFrameCanvas } from "./SpriteFrameCanvas";
import { usePlayerState } from "./usePlayerState";

/** The lesson's still until its first picture (see startStill.ts). */
export function StartStill() {
  const frame = usePlayerState(({ ui }) => ui.startStill);
  if (!frame) return null;
  return (
    <SpriteFrameCanvas
      frame={frame}
      data-video-player-start-still=""
      className="pointer-events-none absolute inset-0 z-[1] size-full bg-black object-contain"
    />
  );
}
