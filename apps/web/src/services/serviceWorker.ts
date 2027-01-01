/**
 * The site's one service worker and the editor-cache warm-up.
 *
 * The worker itself is public/sw.js (push notifications, plus the theme
 * editor's asset cache). This module only asks for it, never replaces one:
 * a site has one worker for "/", and a deployment that registers its own
 * (cloud's offline-sw.js, which loads /sw.js inside it) keeps it.
 */
const SW_URL = "/sw.js";

let registering: Promise<ServiceWorkerRegistration> | null = null;

export function ensureSiteServiceWorker(): Promise<ServiceWorkerRegistration> {
  registering ??= (async () => {
    const existing = await navigator.serviceWorker.getRegistration("/");
    if (!existing || new URL(existing.scope).pathname !== "/") {
      await navigator.serviceWorker.register(SW_URL, { scope: "/" });
    }
    return navigator.serviceWorker.ready;
  })().catch((error: unknown) => {
    registering = null;
    throw error;
  });
  return registering;
}

/**
 * Asks the worker to keep this build's editor assets on the device.
 *
 * Called after the editor has opened, so the browser's own HTTP cache
 * already holds the chunks: the worker copies them instead of downloading a
 * second time. The next open reuses those hashed assets from the cache, and
 * the editor's static assets can load without the network. This warming does
 * not cache API responses or make settings.json available offline: only the
 * account-scoped local snapshot of the last applied theme is restored for
 * first paint, while settings.json itself still comes from the API. Nothing
 * here is fatal: a browser without a worker, or a build with no manifest (the
 * dev server), simply keeps loading as before.
 */
export function warmEditorAssetCache(): void {
  // The dev server serves unhashed modules and has no asset manifest; a
  // deployment's build does. Skipping here also leaves HMR alone.
  if (!import.meta.env.PROD) return;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }
  ensureSiteServiceWorker()
    .then((registration) => {
      const worker = registration.active ?? navigator.serviceWorker.controller;
      worker?.postMessage({ type: "veolms:editor-cache-warm" });
    })
    .catch(() => {
      // The editor still loads from the network.
    });
}
