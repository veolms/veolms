import type {
  SiteSection,
  SiteSectionLayout,
  SiteSectionStyle,
  SiteSectionType,
  SiteThemeId,
} from "@veolms/contracts";
import { newSection, type SectionDefaultSettings } from "./defaults.ts";

/**
 * A ready-made section: a type with a layout and filled words, shown in the
 * editor's Add panel (PRD TPL-07). Presets name tones and steps, never
 * colours or fonts, so they suit every theme and brand colour (TPL-03).
 */
export interface SitePreset<Type extends SiteSectionType = SiteSectionType> {
  id: string;
  type: Type;
  layout: SiteSectionLayout<Type>;
  label: string;
  settings?: Partial<SectionDefaultSettings<Type>>;
  style?: SiteSectionStyle;
}

function preset<Type extends SiteSectionType>(
  id: string,
  type: Type,
  layout: SiteSectionLayout<Type>,
  label: string,
  settings?: Partial<SectionDefaultSettings<Type>>,
  style?: SiteSectionStyle,
): SitePreset<Type> {
  return { id, type, layout, label, settings, style };
}

const NO_IMAGE = { src: "", alt: "" };
const NO_LINK = { kind: "none" } as const;
const COURSES = { kind: "courses" } as const;

function piece(
  kind: "heading" | "text" | "list" | "button" | "divider" | "spacer",
  text = "",
  button = { label: "", link: NO_LINK as { kind: "none" } | typeof COURSES },
) {
  return {
    kind,
    text,
    image: NO_IMAGE,
    button,
    url: "",
    ratio: "auto" as const,
    size: "md" as const,
  };
}

export const SITE_PRESETS: readonly SitePreset[] = [
  // Hero
  preset("hero-centered", "hero", "centered", "Big headline"),
  preset("hero-split", "hero", "split", "Headline with picture", {
    eyebrow: "New batch",
    heading: "Build real projects, get job-ready",
  }),
  preset("hero-banner", "hero", "banner", "Full-width banner", {
    heading: "Learn from someone who does it every day",
  }),
  preset("hero-gradient", "hero", "gradient", "Colourful launch", {
    eyebrow: "Launch offer",
    heading: "The course you have been waiting for",
    secondary: { label: "Watch a free lesson", link: COURSES },
  }),
  preset(
    "hero-course",
    "hero",
    "split",
    "Hero for a course",
    {
      eyebrow: "Online course",
      heading: "Master the skill in 30 days",
      subheading:
        "Step-by-step lessons, practice after every lesson and help when you are stuck.",
      primary: { label: "Enrol now", link: COURSES },
      secondary: { label: "See what's inside", link: COURSES },
    },
    { card: "elevated" },
  ),
  // Features
  preset("features-grid", "features", "grid", "Three reasons"),
  preset("features-list", "features", "list", "Reasons as a list"),
  preset("features-cards", "features", "cards", "Cards with emoji"),
  preset("features-bento", "features", "bento", "Bento boxes", {
    heading: "Everything you need in one place",
  }),
  preset("features-steps", "features", "steps", "How it works", {
    heading: "How it works",
    items: [
      { mark: "1", title: "Join", text: "Pick a course and start in minutes." },
      { mark: "2", title: "Learn", text: "Short lessons with practice." },
      { mark: "3", title: "Build", text: "Finish a project you can show." },
    ],
  }),
  preset("features-checklist", "features", "checklist", "What you get", {
    heading: "What you get",
    items: [
      { mark: "✓", title: "Lifetime access", text: "" },
      { mark: "✓", title: "Practice after every lesson", text: "" },
      { mark: "✓", title: "Certificate when you finish", text: "" },
    ],
  }),
  // Courses
  preset("courses-grid", "courses", "grid", "Course cards"),
  preset("courses-list", "courses", "list", "Course list", {
    heading: "All courses",
  }),
  preset("courses-row", "courses", "row", "Swipe row", {
    heading: "Newest courses",
    limit: 8,
  }),
  // Testimonials
  preset("testimonials-grid", "testimonials", "grid", "Reviews grid"),
  preset(
    "testimonials-spotlight",
    "testimonials",
    "spotlight",
    "One big review",
  ),
  preset("testimonials-wall", "testimonials", "wall", "Wall of love", {
    heading: "Loved by students",
  }),
  preset("testimonials-marquee", "testimonials", "marquee", "Moving reviews"),
  // FAQ
  preset("faq-accordion", "faq", "accordion", "Open and close"),
  preset("faq-columns", "faq", "columns", "Two columns", {
    heading: "Before you join",
  }),
  // Call to action
  preset("cta-banner", "cta", "banner", "Closing banner"),
  preset("cta-card", "cta", "card", "Card with button"),
  preset("cta-split", "cta", "split", "Words and button side by side", {
    heading: "Not sure yet?",
    text: "Watch a free lesson and decide for yourself.",
    button: { label: "Watch free", link: COURSES },
  }),
  preset("cta-gradient", "cta", "gradient", "Colourful closing", {
    heading: "Start today",
  }),
  // Link in bio
  preset("links-stack", "links", "stack", "Button stack", {
    name: "Your name",
    bio: "Teacher, maker, learner.",
  }),
  preset("links-pills", "links", "pills", "Small pills", {
    name: "Your name",
  }),
  // Footer
  preset("footer-simple", "footer", "simple", "Simple footer"),
  preset("footer-columns", "footer", "columns", "Footer with columns", {
    tagline: "Learn something useful every day.",
  }),
  // Header
  preset("header-classic", "header", "classic", "Logo left, links right"),
  preset("header-centered", "header", "centered", "Centred logo"),
  preset("header-minimal", "header", "minimal", "Just the button", {
    links: [],
  }),
  // Logos
  preset("logos-grid", "logos", "grid", "Logo grid"),
  preset("logos-marquee", "logos", "marquee", "Moving logos", {
    heading: "As seen on",
  }),
  // Numbers
  preset("stats-inline", "stats", "inline", "Numbers in a line"),
  preset("stats-cards", "stats", "cards", "Number cards"),
  preset("stats-band", "stats", "band", "Coloured band", { tone: "brand" }),
  // Pricing
  preset("pricing-cards", "pricing", "cards", "Two plans"),
  preset("pricing-single", "pricing", "single", "One price", {
    heading: "One price, everything included",
    plans: [
      {
        name: "Full course",
        price: "₹2,999",
        compareAt: "₹5,999",
        period: "one-time",
        features: "Every lesson\nPractice projects\nCertificate",
        button: { label: "Enrol now", link: COURSES },
        highlight: true,
        badge: "",
      },
    ],
  }),
  preset("pricing-three", "pricing", "cards", "Three plans", {
    plans: [
      {
        name: "Basic",
        price: "₹999",
        compareAt: "",
        period: "one-time",
        features: "Recorded lessons\nPractice exercises",
        button: { label: "Choose Basic", link: COURSES },
        highlight: false,
        badge: "",
      },
      {
        name: "Pro",
        price: "₹2,999",
        compareAt: "",
        period: "one-time",
        features: "Everything in Basic\nProjects with review\nCertificate",
        button: { label: "Choose Pro", link: COURSES },
        highlight: true,
        badge: "Best value",
      },
      {
        name: "Mentored",
        price: "₹7,999",
        compareAt: "",
        period: "one-time",
        features: "Everything in Pro\nWeekly live calls\n1:1 career review",
        button: { label: "Choose Mentored", link: COURSES },
        highlight: false,
        badge: "",
      },
    ],
  }),
  // About
  preset("about-left", "about", "left", "Photo on the left"),
  preset("about-right", "about", "right", "Photo on the right"),
  preset("about-centered", "about", "centered", "Centred story", {
    eyebrow: "Our story",
    heading: "Why this academy exists",
  }),
  // Countdown
  preset("countdown-banner", "countdown", "banner", "Offer banner"),
  preset("countdown-boxes", "countdown", "boxes", "Big timer boxes", {
    heading: "Doors close in",
  }),
  // Guarantee
  preset("guarantee-badge", "guarantee", "badge", "Money-back seal"),
  preset("guarantee-row", "guarantee", "row", "Trust row", {
    heading: "Safe to try",
  }),
  // Video
  preset("video-wide", "video", "wide", "Wide video"),
  preset("video-split", "video", "split", "Video with words", {
    heading: "Watch a free lesson",
    button: { label: "Start learning", link: COURSES },
  }),
  // Gallery
  preset("gallery-grid", "gallery", "grid", "Picture grid"),
  preset("gallery-masonry", "gallery", "masonry", "Masonry wall", {
    heading: "Student projects",
  }),
  preset("gallery-row", "gallery", "row", "Swipe row"),
  // Text
  preset("text-narrow", "text", "narrow", "Paragraphs"),
  preset("text-columns", "text", "columns", "Two text columns"),
  // Buy bar
  preset("buybar-bar", "buybar", "bar", "Price and button"),
  preset("buybar-offer", "buybar", "bar", "Offer price", {
    title: "Launch offer",
    price: "₹1,499",
    compareAt: "₹2,999",
    button: { label: "Grab the offer", link: COURSES },
  }),
  // Instructor
  preset("instructor-card", "instructor", "card", "Teacher card"),
  preset("instructor-left", "instructor", "left", "Photo on the left"),
  preset("instructor-right", "instructor", "right", "Photo on the right"),
  // Social links
  preset("social-row", "social", "row", "Icon row"),
  preset("social-cards", "social", "cards", "Link cards", {
    heading: "Find me online",
  }),
  // Rich text
  preset("richtext-narrow", "richtext", "narrow", "Article"),
  preset("richtext-wide", "richtext", "wide", "Wide article", {
    heading: "Who this is for",
    blocks: [
      {
        kind: "paragraph",
        text: "This course is for **beginners** and people who learned a little and got stuck.",
      },
      {
        kind: "list",
        text: "Students\nWorking people changing jobs\nAnyone who likes to build",
      },
      { kind: "quote", text: "The best time to start was yesterday." },
    ],
  }),
  // Columns
  preset("columns-equal", "columns", "equal", "Two equal columns"),
  preset("columns-three", "columns", "equal", "Three columns", {
    columns: ["Learn", "Practise", "Get help"].map((title) => ({
      elements: [
        piece("heading", title),
        piece("text", "A short line about this part of the course."),
      ],
    })),
  }),
  preset("columns-wide-left", "columns", "wide-left", "Wide left column"),
  preset("columns-sidebar", "columns", "sidebar", "Words and a button", {
    columns: [
      {
        elements: [
          piece("heading", "Have a question?"),
          piece("text", "Write to us and we will answer within a day."),
        ],
      },
      {
        elements: [
          piece("button", "", { label: "See the courses", link: COURSES }),
        ],
      },
    ],
  }),
];

/** A preset by its id. */
export function sitePreset(id: string): SitePreset | undefined {
  return SITE_PRESETS.find((entry) => entry.id === id);
}

/** A new section from a preset, with fresh ids. */
export function presetSection(
  entry: SitePreset,
  themeId: SiteThemeId,
): SiteSection {
  const section = newSection(
    entry.type,
    themeId,
    entry.settings as Partial<SectionDefaultSettings<SiteSectionType>>,
  );
  return {
    ...section,
    layout: entry.layout,
    ...(entry.style ? { style: structuredClone(entry.style) } : {}),
  } as SiteSection;
}
