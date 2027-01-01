/**
 * When a page's own code starts to download.
 *
 * A prerendered page names every module it starts with (about 230 small
 * files) in its head, so that the browser finds them at once. None of them
 * is needed for the first paint, and asked for straight away they take the
 * line from what is: its stylesheets and its picture. They were therefore
 * marked `fetchpriority="low"`. Chrome sends only ten low-priority requests
 * at a time and waits for an answer before the next, so on a phone (vivo
 * V2055, 4G, 1 Dec 2026) files that download in 0.8 s took 4 s, with the
 * line and the processor idle: the app started at 5.1 s.
 *
 * So the links are held back (a media query that matches nothing) and let go
 * together, at their usual priority, once the page has painted. On the same
 * phone the first paint is as early as before and the app starts at 2.3 s.
 *
 * A large picture that is still on its way when the page paints is given a
 * moment to arrive first. A page that cannot paint (a tab in the background)
 * waits for nothing. A browser that does not know `media` on these links
 * fetches them at once, as it would have without any of this.
 */
export const HELD_BACK_MEDIA = "not all";

/** As React and React Router write them. */
export const MODULE_PRELOAD_LINK = '<link rel="modulepreload" ';
export const HELD_BACK_MODULE_PRELOAD_LINK = `<link rel="modulepreload" media="${HELD_BACK_MEDIA}" `;

function releaseStartupModules(config: {
  media: string;
  pictureMs: number;
  paintMs: number;
}) {
  const doc = document;
  let released = false;
  const open = () => {
    doc
      .querySelectorAll(
        'link[rel="modulepreload"][media="' + config.media + '"]',
      )
      .forEach((link) => link.removeAttribute("media"));
  };
  const release = () => {
    if (released) return;
    released = true;
    open();
    if (doc.readyState === "loading") {
      doc.addEventListener("DOMContentLoaded", open);
    }
  };
  const painted = () => {
    const picture = [...doc.images].find((image) => {
      if (!image.getAttribute("src")) return false;
      if (image.complete && image.naturalWidth > 0) return false;
      const box = image.getBoundingClientRect();
      return (
        box.width * box.height > 30_000 &&
        box.top < innerHeight &&
        box.bottom > 0
      );
    });
    if (!picture) return release();
    picture.addEventListener("load", release);
    picture.addEventListener("error", release);
    setTimeout(release, config.pictureMs);
  };
  if (doc.visibilityState !== "visible") return release();
  try {
    new PerformanceObserver((list, observer) => {
      if (!list.getEntriesByName("first-contentful-paint").length) return;
      observer.disconnect();
      painted();
    }).observe({ type: "paint", buffered: true });
  } catch {
    return release();
  }
  setTimeout(release, config.paintMs);
}

/** Runs from the document's head (see root.tsx). */
export const getStartupModulesScript = () =>
  `(${releaseStartupModules.toString()})(${JSON.stringify({
    media: HELD_BACK_MEDIA,
    pictureMs: 600,
    paintMs: 1500,
  })});`;
