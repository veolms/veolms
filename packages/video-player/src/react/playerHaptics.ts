/**
 * The haptic feedback the player plays, by what happened:
 *
 * - `drag-start`: the subtitles were picked up to be moved.
 * - `tick`: a pinch passed or snapped to the zoom that fills the player.
 *
 * The names match the native apps' `haptics.perform` effects, so a page
 * inside one can hand them on unchanged.
 */
export type PlayerHapticEffect = "drag-start" | "tick";

/**
 * Plays `effect`. `fallbackMs` is how long the player itself would
 * vibrate, for a handler that falls back to the browser's vibration.
 */
export type PlayerHapticHandler = (
  effect: PlayerHapticEffect,
  fallbackMs: number,
) => void;
