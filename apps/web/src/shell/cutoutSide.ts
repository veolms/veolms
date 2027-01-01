/**
 * Which side of the screen the iPhone's Dynamic Island (or notch) is on in
 * landscape, as `<html data-cutout-side="left|right">`; no attribute in
 * portrait. The page leaves a plain strip only on that side
 * (`styles/base/foundation.css`, `--app-inset-left/right`): WebKit reports
 * the same inset on both sides, and CSS can tell landscape from portrait but
 * not which way round the phone is turned.
 *
 * Turned counter-clockwise (`landscape-primary`), the island is on the left;
 * clockwise (`landscape-secondary`), on the right. Runs before the first
 * paint and follows rotation. Only on iPhone and iPad WebKit, the one place
 * the insets are used, so other browsers never get the attribute; without
 * `screen.orientation` both sides keep their inset.
 */
export function getCutoutSideScript(): string {
  return `(function(){try{if(!window.CSS||!CSS.supports("-webkit-touch-callout","none"))return;var o=screen.orientation;if(!o)return;var r=document.documentElement;var u=function(){var t=o.type,s=t==="landscape-primary"?"left":t==="landscape-secondary"?"right":null;if(s){if(r.getAttribute("data-cutout-side")!==s)r.setAttribute("data-cutout-side",s)}else if(r.hasAttribute("data-cutout-side"))r.removeAttribute("data-cutout-side")};u();o.addEventListener("change",u)}catch(e){}})();`;
}
