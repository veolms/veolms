export type SeekGestureMode = "pending" | "seek" | "scroll";

export interface SeekGestureState {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  mode: SeekGestureMode;
}

/** Finger travel (px) before locking into horizontal seek or yielding to vertical scroll. */
export const VOICE_SEEK_DECIDE_PX = 6;
/** Horizontal movement must clearly exceed vertical travel to claim the gesture as a seek. */
export const VOICE_HORIZONTAL_SEEK_RATIO = 1.25;

export function createSeekGesture(
  pointerId: number,
  pointerType: string,
  clientX: number,
  clientY: number,
): SeekGestureState {
  return {
    pointerId,
    pointerType,
    startX: clientX,
    startY: clientY,
    mode: "pending",
  };
}

/**
 * Classifies pointer movement on a voice waveform so vertical touch drags scroll
 * the chat cleanly while horizontal drags seek the waveform.
 */
export function stepSeekGesture(
  gesture: SeekGestureState,
  clientX: number,
  clientY: number,
): { nextMode: SeekGestureMode; shouldCapture: boolean; shouldSeek: boolean } {
  if (gesture.mode === "seek") {
    return { nextMode: "seek", shouldCapture: false, shouldSeek: true };
  }
  if (gesture.mode === "scroll") {
    return { nextMode: "scroll", shouldCapture: false, shouldSeek: false };
  }

  const absDx = Math.abs(clientX - gesture.startX);
  const absDy = Math.abs(clientY - gesture.startY);
  if (absDx < VOICE_SEEK_DECIDE_PX && absDy < VOICE_SEEK_DECIDE_PX) {
    return { nextMode: "pending", shouldCapture: false, shouldSeek: false };
  }

  if (absDx > absDy * VOICE_HORIZONTAL_SEEK_RATIO) {
    return { nextMode: "seek", shouldCapture: true, shouldSeek: true };
  }

  return { nextMode: "scroll", shouldCapture: false, shouldSeek: false };
}

/**
 * Whether lifting a stationary pointer (no drag past threshold) should seek:
 * desktop mouse clicks always seek; touch only seeks while playing or already
 * scrub-active so scrolling or brief touches on a paused message never show the wave.
 */
export function shouldSeekOnPointerUp(
  gesture: SeekGestureState,
  options: { isPlaying: boolean; hasProgress: boolean },
): boolean {
  if (gesture.mode === "seek") return true;
  if (gesture.mode === "scroll") return false;
  return (
    gesture.pointerType === "mouse" || options.isPlaying || options.hasProgress
  );
}
