/**
 * Links to a live class, kept apart from the class page so the workshop
 * pages can link to it without loading the call code (LiveKit).
 */
/** Same as WORKSHOPS_PATH in WorkshopsPage, not imported so the class
 * window does not load the workshops page. */
export const LIVE_WORKSHOPS_PATH = "/workshops";

/** The class page: /workshops/:workshopSlug/live/:sessionId */
export function liveClassPath(workshopSlug: string, sessionId: string): string {
  return `${LIVE_WORKSHOPS_PATH}/${workshopSlug}/live/${sessionId}`;
}

/** The tab name a class opens in: one tab per class, reused. */
export function liveWindowName(sessionId: string): string {
  return `veo-live-${sessionId}`;
}

/**
 * Opens the class in a new tab of its own, as Meet does: no sidebar, the
 * whole tab for the class, and the workshop page stays in its tab. Pressing
 * Join again goes back to the open tab. Phones, the app's WebView and
 * blocked pop-ups open it in this tab.
 */
export function openLiveClass(
  path: string,
  navigateHere: (path: string) => void,
): void {
  const sessionId = path.split("/").at(-1) ?? "class";
  const small = window.matchMedia(
    "(max-width: 767px), (pointer: coarse)",
  ).matches;
  const inApp = /\bwv\b|VeoLMSApp/i.test(navigator.userAgent);
  if (small || inApp) {
    navigateHere(path);
    return;
  }
  // No window features: the browser opens a tab, not a pop-up window.
  const opened = window.open(path, liveWindowName(sessionId));
  if (opened) opened.focus();
  else navigateHere(path);
}
