/**
 * Lets a new release's service worker take over at once.
 *
 * The browser looks for a new worker only after the page has loaded, so the
 * first opening after a release went through the worker of the release
 * before: with the one before December 2026, which wrote every file to disk
 * before handing it over, that opening stood on placeholders for 7 to 10 s.
 *
 * Asked for from the document's head, only in a browser that has a worker,
 * and only when this document came from the network: one that opens from
 * the device (an extension's worker, as cloud's offline-sw.js) has the
 * current worker already, and its openings ask for nothing.
 */
function updateFromHead(config: { fromDeviceMs: number }) {
  try {
    const workers = navigator.serviceWorker;
    if (!workers || !workers.controller) return;
    const opened = performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined;
    if (
      opened &&
      opened.responseStart - opened.fetchStart < config.fromDeviceMs
    )
      return;
    workers
      .getRegistration()
      .then((registration) => registration && registration.update())
      .catch(() => {});
  } catch {
    // The browser looks for it later, as it does by itself.
  }
}

/** Runs from the document's head (see root.tsx). */
export const getWorkerUpdateScript = () =>
  `(${updateFromHead.toString()})(${JSON.stringify({ fromDeviceMs: 60 })});`;
