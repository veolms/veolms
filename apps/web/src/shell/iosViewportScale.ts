/**
 * Adds a viewport tag with `maximum-scale=1` on iPhone and iPad WebKit only
 * (Safari and the iOS app), before the first paint.
 *
 * iOS zooms the page in when a text field under 16px gets focus, and the
 * zoom stays after the keyboard closes. Most of the app's fields are smaller,
 * and there is no shared field component to raise them all. With
 * `maximum-scale=1`:
 * - Safari no longer zooms on focus, while pinch-zoom still works (Safari
 *   ignores the limit for the person's own pinch, for accessibility).
 * - The iOS app's web view also stops pinch-zoom, unless the app sets
 *   `ignoresViewportScaleLimits`.
 *
 * The script owns a tag of its own, added at the end of `<head>` (WebKit uses
 * the last viewport tag); the one `root.tsx` renders is never changed, so
 * hydration finds it as rendered. Gated on a WebKit-on-iOS feature
 * (`-webkit-touch-callout`), never on the User-Agent: Android, desktop and
 * other browsers get no second tag and keep today's viewport.
 */
export function getIosViewportScaleScript(): string {
  return `(function(){try{if(!window.CSS||!CSS.supports("-webkit-touch-callout","none"))return;var b=document.querySelector('meta[name="viewport"]');if(!b)return;var m=document.createElement("meta");m.name="viewport";m.setAttribute("data-ios-viewport-scale","");m.content=(b.getAttribute("content")||"")+", maximum-scale=1";document.head.appendChild(m)}catch(e){}})();`;
}
