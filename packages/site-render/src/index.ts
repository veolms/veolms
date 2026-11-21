import { brandFonts, fontFaceCss } from "./fonts.ts";
import {
  SITE_THEMES,
  type SiteLook,
  type SitePageDocument,
  type SiteSection,
  type SiteSectionType,
} from "@veolms/contracts";
import type { SiteRenderContext } from "./context.ts";
import { sectionLook, sectionStyleCss } from "./section-style.ts";
import { html, raw, type Html } from "./html.ts";
import { about } from "./sections/about.ts";
import { buybar } from "./sections/buybar.ts";
import { countdown } from "./sections/countdown.ts";
import { courses } from "./sections/courses.ts";
import { cta } from "./sections/cta.ts";
import { faq } from "./sections/faq.ts";
import { features } from "./sections/features.ts";
import { footer } from "./sections/footer.ts";
import { gallery } from "./sections/gallery.ts";
import { guarantee } from "./sections/guarantee.ts";
import type { SectionRenderer } from "./sections/frame.ts";
import { header } from "./sections/header.ts";
import { hero } from "./sections/hero.ts";
import { links } from "./sections/links.ts";
import { logos } from "./sections/logos.ts";
import { pricing } from "./sections/pricing.ts";
import { stats } from "./sections/stats.ts";
import { testimonials } from "./sections/testimonials.ts";
import { text } from "./sections/text.ts";
import { video } from "./sections/video.ts";
import { columns } from "./sections/columns.ts";
import { instructor } from "./sections/instructor.ts";
import { richtext } from "./sections/richtext.ts";
import { social } from "./sections/social.ts";
import {
  BASE_CSS,
  MOTION_SCRIPT,
  motionLevel,
  siteAttributes,
  themeCss,
} from "./theme-css.ts";

export { MOTION_SCRIPT, motionLevel, siteAttributes } from "./theme-css.ts";

export type { SiteRenderContext } from "./context.ts";
export { resolveLink } from "./context.ts";
export { escapeHtml } from "./html.ts";
export { SITE_IMAGE_WIDTHS, imageSrcSet } from "./images.ts";
export { SAMPLE_PHOTOS, isSamplePhoto } from "./samples.ts";
export {
  SITE_FONTS,
  brandFonts,
  fontFaceCss,
  fontFilePackage,
  siteFont,
  type SiteFont,
} from "./fonts.ts";
export {
  SECTION_DEFAULTS,
  newItemId,
  newSection,
  newSectionId,
  pageTemplate,
  withItemIds,
  type SectionDefaultSettings,
} from "./defaults.ts";
export {
  SITE_PRESETS,
  presetSection,
  sitePreset,
  type SitePreset,
} from "./presets.ts";
export {
  SITE_TEMPLATES,
  SITE_TEMPLATE_GROUPS,
  siteTemplate,
  templatePage,
  templateSections,
  type SiteTemplate,
  type SiteTemplateGroup,
} from "./templates.ts";

/**
 * Page JSON to HTML (creator-features/40 §4.5). Plain TypeScript with no
 * React, so the API can run it at publish time and the editor can run the
 * same code for its preview. Visitors get HTML and CSS only: no script.
 */

const RENDERERS: { [Type in SiteSectionType]: SectionRenderer<Type> } = {
  hero,
  features,
  courses,
  testimonials,
  faq,
  cta,
  links,
  footer,
  header,
  logos,
  stats,
  pricing,
  about,
  countdown,
  guarantee,
  video,
  gallery,
  text,
  buybar,
  instructor,
  social,
  richtext,
  columns,
};

function renderSection(
  section: SiteSection,
  context: SiteRenderContext,
): Html | null {
  const renderer = RENDERERS[section.type] as SectionRenderer<
    typeof section.type
  >;
  return renderer.render(section as never, context);
}

/**
 * The order sections are drawn in, the same for the editor and the live
 * page: headers first, footers last, everything else as the creator
 * arranged it.
 */
export function orderSections<Section extends { type: string }>(
  sections: readonly Section[],
): Section[] {
  const rank = (section: Section) =>
    section.type === "header" ? 0 : section.type === "footer" ? 2 : 1;
  return sections
    .map((section, index) => ({ section, index }))
    .sort((a, b) => rank(a.section) - rank(b.section) || a.index - b.index)
    .map(({ section }) => section);
}

/** One section's HTML; empty when visitors would see nothing. */
export function renderSectionHtml(
  section: SiteSection,
  context: SiteRenderContext,
): string {
  return renderSection(section, context)?.value ?? "";
}

/**
 * The page's CSS: the theme, the shared base, and only the sections the
 * page uses (all of them when `types` is left out, as in the editor).
 */
export function siteCss(
  look: Pick<SiteLook, "themeId" | "brand">,
  types?: Iterable<SiteSectionType>,
  /** The design classes the page's sections use; all of them when left out. */
  styleClasses?: ReadonlySet<string>,
  /** Where the brand's font files are served; without it, none load. */
  fontUrl?: (file: string) => string,
): string {
  const used = new Set(types ?? (Object.keys(RENDERERS) as SiteSectionType[]));
  const sectionCss = [...used].sort().map((type) => RENDERERS[type].css.trim());
  return [
    fontUrl ? fontFaceCss(brandFonts(look), fontUrl) : "",
    themeCss(SITE_THEMES[look.themeId], look.brand),
    BASE_CSS.trim(),
    sectionStyleCss(styleClasses),
    ...sectionCss,
  ]
    .join("\n")
    .replace(/\n{2,}/gu, "\n");
}

/**
 * The motion script's tag, byte for byte: the live page's security policy
 * allows it by its hash. Kept out of the `html` template so formatting can
 * never add a space inside it.
 */
const MOTION_TAG = raw("<script>" + MOTION_SCRIPT + "</script>");

export interface RenderedSitePage {
  html: string;
  /** Course ids the page shows, to re-render it when one changes. */
  courseIds: string[];
}

/** A whole published page: one HTML file with its CSS inline. */
export function renderSitePage(input: {
  document: SitePageDocument;
  look: SiteLook;
  context: SiteRenderContext;
  /** The page's address, for its canonical and share tags. */
  canonicalUrl?: string;
}): RenderedSitePage {
  const { document, look, context } = input;
  const theme = SITE_THEMES[look.themeId];
  const body: Html[] = [];
  const footers: Html[] = [];
  const headers: Html[] = [];
  const types = new Set<SiteSectionType>();
  const styleClasses = new Set<string>();
  const courseIds = new Set<string>();
  for (const section of orderSections(document.sections)) {
    // As visitors see it; a template preview also shows its sample quotes.
    const rendered = renderSection(section, {
      ...context,
      mode: context.mode === "template" ? "template" : "live",
    });
    if (!rendered) continue;
    types.add(section.type);
    for (const name of sectionLook(section).classes) styleClasses.add(name);
    if (section.type === "footer") footers.push(rendered);
    else if (section.type === "header") headers.push(rendered);
    else body.push(rendered);
    if (section.type === "courses") {
      const shown =
        section.settings.source === "picked"
          ? section.settings.courseIds
          : context.latestCourses
              .slice(0, section.settings.limit)
              .map((course) => course.id);
      shown.forEach((id) => courseIds.add(id));
    }
  }
  const title = document.seo.title || context.academyName;
  const description = document.seo.description;
  const themeColour =
    look.colourMode === "dark" ? theme.dark.bg : theme.light.bg;
  // Our own fixed values only (enum members), so they need no escaping.
  const attributes = Object.entries(siteAttributes(look))
    .map(([name, value]) => `${name}="${value}"`)
    .join(" ");
  // The heading font is in view first: fetched with the page, not after.
  const headingFile = brandFonts(look)[0]?.faces.find(
    (face) =>
      !face.italic && (face.weight === "700" || face.weight.includes(" ")),
  )?.file;
  const preloadFont =
    headingFile && context.fontUrl ? context.fontUrl(headingFile) : null;
  const page = html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>${title}</title>
        ${description ? html`<meta name="description" content="${description}" />` : null}
        <meta property="og:title" content="${title}" />
        ${description ? html`<meta property="og:description" content="${description}" />` : null}
        <meta property="og:site_name" content="${context.academyName}" />
        ${input.canonicalUrl ? html`<link rel="canonical" href="${input.canonicalUrl}" /><meta property="og:url" content="${input.canonicalUrl}" />` : null}
        <meta
          name="color-scheme"
          content="${look.colourMode === "system" ? "light dark" : look.colourMode}"
        />
        <meta name="theme-color" content="${themeColour}" />
        ${preloadFont ? html`<link rel="preload" as="font" type="font/woff2" href="${preloadFont}" crossorigin />` : null}
        <style>
          ${raw(siteCss(look, types, styleClasses, context.fontUrl))}
        </style>
      </head>
      <body class="vp-site" ${raw(attributes)}>
        ${headers}
        <main>${body}</main>
        ${footers}
        ${motionLevel(look) === "off" && !types.has("countdown") ? null : MOTION_TAG}
      </body>
    </html>`;
  return { html: page.value, courseIds: [...courseIds] };
}
