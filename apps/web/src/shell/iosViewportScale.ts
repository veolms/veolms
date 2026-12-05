import { NATIVE_BRIDGE_NAME } from "../native-bridge/nativeBridge";

/**
 * Inside the iOS app only, adds a viewport tag with `maximum-scale=1` before
 * the first paint, so the page does not zoom in when a text field under 16px
 * gets focus, and pinch-zoom is off as in a native screen.
 *
 * The app is recognised by the bridge's message handler, which WebKit
 * installs before any page script runs (the same check as the bridge SDK's
 * `isNativeEndpointPresent`). Safari, other iOS browsers and in-app browsers
 * have no such handler, so they keep today's viewport and pinch-zoom: a
 * WKWebView host left on its defaults would honour `maximum-scale=1` and
 * lock pinch there. The User-Agent is never read.
 *
 * The script owns a tag of its own, added at the end of `<head>` (WebKit uses
 * the last viewport tag); the one `root.tsx` renders is never changed, so
 * hydration finds it as rendered.
 *
 * It is embedded as text, so it reads nothing from outside itself but its
 * arguments.
 */
function addIosAppViewportScale(bridgeName: string) {
  try {
    const webkit = (
      window as unknown as {
        webkit?: { messageHandlers?: Record<string, unknown> };
      }
    ).webkit;
    const handlers = webkit && webkit.messageHandlers;
    const handler = (handlers && handlers[bridgeName]) as
      { postMessage?: unknown } | undefined;
    if (!handler || typeof handler.postMessage !== "function") return;
    const base = document.querySelector('meta[name="viewport"]');
    if (!base) return;
    const meta = document.createElement("meta");
    meta.name = "viewport";
    meta.setAttribute("data-ios-viewport-scale", "");
    meta.content = `${base.getAttribute("content") || ""}, maximum-scale=1`;
    document.head.appendChild(meta);
  } catch {
    // The page keeps the viewport root.tsx renders.
  }
}

/** Runs from the document's head (see root.tsx). */
export const getIosViewportScaleScript = () =>
  `(${addIosAppViewportScale.toString()})(${JSON.stringify(NATIVE_BRIDGE_NAME)});`;
