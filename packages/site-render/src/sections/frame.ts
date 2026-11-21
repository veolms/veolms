import type {
  SiteSectionResponsive,
  SiteSectionStyle,
  SiteAnimation,
  SiteHideOn,
  SiteImage,
  SiteSectionOf,
  SiteSectionType,
  SiteSpacing,
  SiteTone,
} from "@veolms/contracts";
import type { SiteRenderContext } from "../context.ts";
import { imageSrcSet } from "../images.ts";
import { sampleImage } from "../samples.ts";
import { sectionLook } from "../section-style.ts";
import { accented, html, raw, type Html } from "../html.ts";

export interface SectionRenderer<Type extends SiteSectionType> {
  /** The section's own styles, sent only on pages that use it. */
  css: string;
  /** Null when there is nothing for a visitor to see. */
  render: (
    section: SiteSectionOf<Type>,
    context: SiteRenderContext,
  ) => Html | null;
}

/**
 * The outer `<section>` every section shares: tone, spacing, layout, where
 * it is hidden, and how it comes into view ("auto" follows the theme).
 */
export function frame(
  section: {
    id: string;
    type: string;
    layout: string;
    style?: SiteSectionStyle | undefined;
    responsive?: SiteSectionResponsive | undefined;
  },
  look: {
    tone: SiteTone;
    spacing: SiteSpacing;
    animation?: SiteAnimation | undefined;
    hideOn?: SiteHideOn | undefined;
  },
  /** For the background picture's smaller copies. */
  context: Pick<SiteRenderContext, "imageUrl">,
  inner: Html,
  label?: string,
  /** More classes of our own (never creator text), as `vp-header--sticky`. */
  extraClass = "",
): Html {
  const animation = look.animation ?? "auto";
  const hidden =
    look.hideOn && look.hideOn !== "none" ? ` vp-hide-${look.hideOn}` : "";
  const own = sectionLook(section, context);
  const extra = [extraClass, ...own.classes].filter(Boolean).join(" ");
  return html`<section
    id="${own.anchor ?? section.id}"
    class="vp-s vp-tone-${look.tone} vp-sp-${look.spacing} vp-${section.type} vp-${section.type}--${section.layout}${hidden}${extra ? ` ${extra}` : ""}"
    ${own.style ? html` style="${own.style}"` : null}
    ${animation === "none" ? null : html` data-anim="${animation}"`}
    ${label ? html` aria-label="${label}"` : null}
  >
    ${own.backdrop}${section.style?.dividerTop ? raw('<span class="vp-edge-t" aria-hidden="true"></span>') : null}${section.style?.dividerBottom ? raw('<span class="vp-edge-b" aria-hidden="true"></span>') : null}
    <div class="vp-wrap">${inner}</div>
  </section>`;
}

/** A section heading with its optional introduction. */
export function header(heading: string, intro = ""): Html | null {
  if (!heading && !intro) return null;
  return html`<header class="vp-head">
    ${heading ? html`<h2 class="vp-h2">${accented(heading)}</h2>` : null}${intro ? html`<p class="vp-lead">${intro}</p>` : null}
  </header>`;
}

/**
 * An image, lazy unless it is the first thing on the page. Width and height
 * reserve its space so the page doesn't jump while it loads.
 */
export function image(
  value: SiteImage,
  options: {
    className: string;
    width: number;
    height: number;
    eager?: boolean;
    /**
     * How wide it is drawn, for the browser to pick a size; by default the
     * full screen on a phone and `width` pixels at most elsewhere.
     */
    sizes?: string;
    /** Ready-made smaller copies (course pictures), as `srcset`. */
    srcset?: string;
  },
  context: Pick<SiteRenderContext, "imageUrl" | "sampleUrl">,
): Html | null {
  if (!value.src) {
    return value.sample
      ? sampleImage(
          value.sample,
          options.className,
          value.alt || "Sample picture",
          context.sampleUrl,
          options.eager,
        )
      : null;
  }
  const srcset = options.srcset ?? imageSrcSet(value, context);
  const sizes = options.sizes ?? `(max-width: 719px) 100vw, ${options.width}px`;
  return html`<img
    class="${options.className}"
    src="${value.src}"
    ${srcset ? html`srcset="${srcset}" sizes="${sizes}"` : null}
    alt="${value.alt}"
    width="${options.width}"
    height="${options.height}"
    ${options.eager ? raw('fetchpriority="high"') : raw('loading="lazy"')}
    decoding="async"
  />`;
}
