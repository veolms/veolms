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

/** The window name a class opens in: one window per class, reused. */
export function liveWindowName(sessionId: string): string {
  return `veo-live-${sessionId}`;
}

/**
 * Opens the class in its own window, as a call app: no sidebar, the whole
 * window for the class. Pressing Join again brings the open window to the
 * front. Phones, the app's WebView and blocked pop-ups open it in this tab.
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
  const width = Math.min(1440, Math.round(window.screen.availWidth * 0.9));
  const height = Math.min(900, Math.round(window.screen.availHeight * 0.9));
  const left = Math.round((window.screen.availWidth - width) / 2);
  const top = Math.round((window.screen.availHeight - height) / 2);
  const opened = window.open(
    path,
    liveWindowName(sessionId),
    `popup,width=${width},height=${height},left=${left},top=${top}`,
  );
  if (opened) opened.focus();
  else navigateHere(path);
}
