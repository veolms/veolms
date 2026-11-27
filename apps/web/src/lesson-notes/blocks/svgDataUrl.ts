/**
 * A `data:` address for SVG text kept inside a note.
 *
 * Note pictures drawn in SVG are only ever shown through `<img src>`: an
 * image document never runs script, never loads the page's styles and
 * cannot reach the page, while its own CSS animation still plays. They are
 * never put into the page as markup. `encodeURIComponent` leaves no
 * character that could end the attribute or the address.
 */
const cache = new Map<string, string>();
const CACHE_LIMIT = 200;

export function svgDataUrl(svg: string): string {
  const cached = cache.get(svg);
  if (cached) return cached;
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(svg, url);
  return url;
}
