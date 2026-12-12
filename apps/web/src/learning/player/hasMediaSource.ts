/**
 * Whether this browser can stream a lesson video. The player (Shaka) feeds
 * the video in pieces through Media Source Extensions: `MediaSource`, or
 * `ManagedMediaSource` on iPhones from iOS 17.1. iPhones before 17.1 have
 * neither, and a lesson there failed with the player's generic error
 * (BrowserStack, 22 Nov 2026). The same is what DASH needs.
 *
 * On its own so that the playback bootstrap, which is in the first bundle,
 * can ask without bringing the player's code with it.
 */
export function hasMediaSource(): boolean {
  if (typeof window === "undefined") return true;
  return "MediaSource" in window || "ManagedMediaSource" in window;
}
