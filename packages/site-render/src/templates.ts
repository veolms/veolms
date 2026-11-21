import {
  SITE_PAGE_SCHEMA_VERSION,
  type SitePageDocument,
  type SitePageType,
  type SiteSection,
  type SiteSectionType,
  type SiteThemeId,
} from "@veolms/contracts";
import type { SectionDefaultSettings } from "./defaults.ts";
import { presetSection, sitePreset } from "./presets.ts";

/** What a template is for, as the template picker groups them. */
export const SITE_TEMPLATE_GROUPS = [
  { id: "home", label: "Home" },
  { id: "sales", label: "Course sales" },
  { id: "workshop", label: "Workshop or webinar" },
  { id: "bio", label: "Link in bio" },
  { id: "lead", label: "Free download" },
  { id: "soon", label: "Coming soon" },
  { id: "about", label: "About" },
] as const;
export type SiteTemplateGroup = (typeof SITE_TEMPLATE_GROUPS)[number]["id"];

/**
 * A whole page to start from (PRD TPL-01): sections drawn from presets,
 * with words fitted to the page's purpose. Theme-neutral like presets.
 */
export interface SiteTemplate {
  id: string;
  group: SiteTemplateGroup;
  name: string;
  /** One line: who or what it suits. */
  bestFor: string;
  /** The page type it is filed under (a hint only). */
  pageType: SitePageType;
  sections: readonly TemplateSection[];
}

interface TemplateSection {
  preset: string;
  settings?: Record<string, unknown>;
}

const COURSES = { kind: "courses" } as const;

function section<Type extends SiteSectionType>(
  preset: string,
  settings?: Partial<SectionDefaultSettings<Type>>,
): TemplateSection {
  return { preset, settings };
}

export const SITE_TEMPLATES: readonly SiteTemplate[] = [
  {
    id: "home-classic",
    group: "home",
    name: "Classic academy",
    bestFor: "Academies with a few courses who want a full home page.",
    pageType: "home",
    sections: [
      section("header-classic"),
      section("hero-split"),
      section("stats-inline"),
      section("courses-grid"),
      section("features-cards"),
      section("testimonials-grid"),
      section("faq-accordion"),
      section("cta-banner"),
      section("footer-columns"),
    ],
  },
  {
    id: "home-teacher",
    group: "home",
    name: "One teacher",
    bestFor: "A single creator whose face and story sell the courses.",
    pageType: "home",
    sections: [
      section("header-minimal"),
      section("hero-centered", {
        heading: "Learn with me, one clear step at a time",
      }),
      section("instructor-left"),
      section("courses-row"),
      section("testimonials-spotlight"),
      section("social-row"),
      section("footer-simple"),
    ],
  },
  {
    id: "home-bold",
    group: "home",
    name: "Bold and colourful",
    bestFor: "Young audiences and launches that need energy.",
    pageType: "home",
    sections: [
      section("header-centered"),
      section("hero-gradient"),
      section("logos-marquee"),
      section("features-bento"),
      section("courses-grid"),
      section("stats-band"),
      section("testimonials-marquee"),
      section("cta-gradient"),
      section("footer-simple"),
    ],
  },
  {
    id: "sales-long",
    group: "sales",
    name: "Full sales page",
    bestFor: "A flagship course that needs every reason to buy.",
    pageType: "landing",
    sections: [
      section("hero-course"),
      section("video-split"),
      section("features-checklist"),
      section("features-steps"),
      section("instructor-card"),
      section("testimonials-wall"),
      section("pricing-cards"),
      section("guarantee-badge"),
      section("faq-accordion"),
      section("cta-card"),
      section("buybar-bar"),
      section("footer-simple"),
    ],
  },
  {
    id: "sales-short",
    group: "sales",
    name: "Short and sharp",
    bestFor: "Low-priced courses where people decide quickly.",
    pageType: "landing",
    sections: [
      section("hero-split", {
        eyebrow: "Online course",
        heading: "Learn it this weekend",
        primary: { label: "Buy now", link: COURSES },
      }),
      section("features-list"),
      section("pricing-single"),
      section("guarantee-row"),
      section("faq-columns"),
      section("footer-simple"),
    ],
  },
  {
    id: "sales-launch",
    group: "sales",
    name: "Launch with a deadline",
    bestFor: "A launch or festival offer with a closing date.",
    pageType: "landing",
    sections: [
      section("countdown-banner"),
      section("hero-gradient"),
      section("features-cards"),
      section("pricing-three"),
      section("testimonials-grid"),
      section("countdown-boxes"),
      section("faq-accordion"),
      section("buybar-offer"),
      section("footer-simple"),
    ],
  },
  {
    id: "workshop-live",
    group: "workshop",
    name: "Live workshop",
    bestFor: "A paid live session on a set date.",
    pageType: "landing",
    sections: [
      section("hero-split", {
        eyebrow: "Live workshop",
        heading: "A 2-hour live workshop to get you started",
        subheading:
          "Join live, ask questions as you go and keep the recording.",
        primary: { label: "Book your seat", link: COURSES },
      }),
      section("countdown-boxes", { heading: "Workshop starts in" }),
      section("features-checklist", { heading: "In this workshop" }),
      section("instructor-right"),
      section("faq-accordion"),
      section("cta-banner", {
        heading: "Seats are limited",
        button: { label: "Book your seat", link: COURSES },
      }),
      section("footer-simple"),
    ],
  },
  {
    id: "workshop-webinar",
    group: "workshop",
    name: "Free webinar",
    bestFor: "A free online session that leads to a course.",
    pageType: "landing",
    sections: [
      section("hero-centered", {
        eyebrow: "Free webinar",
        heading: "Learn the three mistakes beginners make",
        primary: { label: "Save my spot", link: COURSES },
      }),
      section("features-steps", { heading: "What we will cover" }),
      section("instructor-card"),
      section("testimonials-spotlight"),
      section("cta-card", {
        heading: "It's free",
        button: { label: "Save my spot", link: COURSES },
      }),
      section("footer-simple"),
    ],
  },
  {
    id: "bio-links",
    group: "bio",
    name: "Link in bio",
    bestFor: "The one link on your Instagram or YouTube profile.",
    pageType: "link_in_bio",
    sections: [
      section("links-stack"),
      section("social-row", { heading: "" }),
      section("footer-simple", { tone: "default" }),
    ],
  },
  {
    id: "lead-freebie",
    group: "lead",
    name: "Free guide",
    bestFor: "Giving away a free guide or lesson to grow your list.",
    pageType: "landing",
    sections: [
      section("hero-split", {
        eyebrow: "Free guide",
        heading: "Get the free starter guide",
        subheading: "Twenty pages of the basics, written for beginners.",
        primary: { label: "Get it free", link: COURSES },
      }),
      section("features-checklist", { heading: "Inside the guide" }),
      section("instructor-left"),
      section("cta-banner", {
        heading: "Free, today",
        button: { label: "Get it free", link: COURSES },
      }),
      section("footer-simple"),
    ],
  },
  {
    id: "soon",
    group: "soon",
    name: "Coming soon",
    bestFor: "Before your first course is ready.",
    pageType: "landing",
    sections: [
      section("hero-centered", {
        eyebrow: "Coming soon",
        heading: "Something new is on its way",
        subheading: "Follow along to hear the day it opens.",
        primary: { label: "", link: { kind: "none" } },
      }),
      section("countdown-boxes", { heading: "Opens in" }),
      section("social-cards", { heading: "Follow along" }),
      section("footer-simple"),
    ],
  },
  {
    id: "about",
    group: "about",
    name: "About us",
    bestFor: "Telling visitors who you are and why you teach.",
    pageType: "landing",
    sections: [
      section("header-classic"),
      section("about-centered"),
      section("stats-cards"),
      section("instructor-left"),
      section("richtext-narrow", {
        heading: "What we believe",
        blocks: [
          {
            kind: "paragraph",
            text: "Learning should be **practical**, honest and kind. Every course here is built around things you will really do.",
          },
          { kind: "quote", text: "Teach what you would want to learn." },
        ],
      }),
      section("cta-banner"),
      section("footer-columns"),
    ],
  },
];

/** A template by its id. */
export function siteTemplate(id: string): SiteTemplate | undefined {
  return SITE_TEMPLATES.find((entry) => entry.id === id);
}

/** The sections of a template, new, in a theme. */
export function templateSections(
  template: SiteTemplate,
  themeId: SiteThemeId,
): SiteSection[] {
  return template.sections.map(({ preset: presetId, settings }) => {
    const entry = sitePreset(presetId);
    if (!entry) throw new Error(`Unknown preset ${presetId}`);
    return presetSection(
      settings
        ? { ...entry, settings: { ...entry.settings, ...settings } }
        : entry,
      themeId,
    );
  });
}

/** A new page document from a template. */
export function templatePage(
  template: SiteTemplate,
  title: string,
  themeId: SiteThemeId,
): SitePageDocument {
  return {
    schemaVersion: SITE_PAGE_SCHEMA_VERSION,
    seo: { title, description: "" },
    sections: templateSections(template, themeId),
  };
}
