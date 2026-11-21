import type { SiteImage } from "@veolms/contracts";
import type { SiteRenderContext } from "./context.ts";

/**
 * The widths the CDN serves an uploaded picture at, the same ones course
 * pictures use (PRD RND-17).
 */
export const SITE_IMAGE_WIDTHS = [160, 240, 320, 480, 640, 960, 1280] as const;

/**
 * A `srcset` for one of our own pictures: every served width up to the
 * picture's own, so nothing is blown up. Null for an outside address, or
 * where no CDN makes the copies (PRD RND-20, RND-21).
 */
export function imageSrcSet(
  value: SiteImage,
  context: Pick<SiteRenderContext, "imageUrl">,
): string | null {
  if (!value.assetId || !context.imageUrl) return null;
  const natural = value.width ?? SITE_IMAGE_WIDTHS.at(-1)!;
  const widths = SITE_IMAGE_WIDTHS.filter(
    (width, index) => width <= natural || index === 0,
  );
  const entries: string[] = [];
  for (const width of widths) {
    const url = context.imageUrl(value.assetId, width);
    if (!url) return null;
    entries.push(`${url} ${width}w`);
  }
  return entries.join(", ");
}
