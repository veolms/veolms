import {
  SITE_PAGE_SCHEMA_VERSION,
  SITE_SECTION_LAYOUTS,
  SITE_THEMES,
  type SitePageDocument,
  type SitePageType,
  type SiteSection,
  type SiteSectionSettings,
  type SiteSectionType,
  type SiteThemeId,
} from "@veolms/contracts";

const NO_LINK = { kind: "none" } as const;
const NO_IMAGE = { src: "", alt: "" };

/**
 * Settings as written here: list items without their ids, which every new
 * section gets fresh (`newSection`).
 */
/** A value with every list item's `id` left out, at any depth. */
type WithoutItemIds<Value> = Value extends readonly (infer Item)[]
  ? WithoutItemIds<Item>[]
  : Value extends { id: string }
    ? {
        [Key in keyof Value as Key extends "id" ? never : Key]: WithoutItemIds<
          Value[Key]
        >;
      }
    : Value extends object
      ? { [Key in keyof Value]: WithoutItemIds<Value[Key]> }
      : Value;

export type SectionDefaultSettings<Type extends SiteSectionType> =
  WithoutItemIds<SiteSectionSettings<Type>>;

/** What a newly added section says before the creator changes it. */
export const SECTION_DEFAULTS: {
  [Type in SiteSectionType]: SectionDefaultSettings<Type>;
} = {
  hero: {
    tone: "default",
    spacing: "lg",
    eyebrow: "",
    heading: "Learn the skill that changes your work",
    subheading:
      "Short, practical lessons you can follow at your own pace, from your phone or laptop.",
    image: NO_IMAGE,
    primary: { label: "See the courses", link: { kind: "courses" } },
    secondary: { label: "", link: NO_LINK },
  },
  features: {
    tone: "default",
    spacing: "md",
    heading: "Why learn with us",
    intro: "",
    items: [
      {
        mark: "🎯",
        title: "Practical",
        text: "Every lesson ends with something you can use.",
      },
      {
        mark: "⏱️",
        title: "At your pace",
        text: "Watch when it suits you, as often as you like.",
      },
      {
        mark: "💬",
        title: "Real help",
        text: "Ask questions and get answers from the teacher.",
      },
    ],
  },
  courses: {
    tone: "muted",
    spacing: "md",
    heading: "Courses",
    intro: "",
    source: "latest",
    courseIds: [],
    limit: 6,
    showPrice: true,
  },
  testimonials: {
    tone: "default",
    spacing: "md",
    heading: "What students say",
    confirmedReal: false,
    items: [],
  },
  faq: {
    tone: "default",
    spacing: "md",
    heading: "Questions",
    items: [
      {
        question: "How long do I have access?",
        answer: "You keep access for as long as the course says on its page.",
      },
      {
        question: "Can I learn on my phone?",
        answer: "Yes. Every lesson works on a phone, a tablet or a computer.",
      },
    ],
  },
  cta: {
    tone: "accent",
    spacing: "md",
    heading: "Ready to start?",
    text: "Join today and take the first lesson in the next five minutes.",
    button: { label: "See the courses", link: { kind: "courses" } },
  },
  links: {
    tone: "default",
    spacing: "lg",
    name: "",
    bio: "",
    image: NO_IMAGE,
    items: [{ label: "See my courses", link: { kind: "courses" } }],
  },
  footer: {
    tone: "muted",
    spacing: "sm",
    tagline: "",
    links: [],
    showLegal: true,
  },
  header: {
    tone: "default",
    spacing: "sm",
    animation: "none",
    links: [{ label: "Courses", link: { kind: "courses" } }],
    button: { label: "Start learning", link: { kind: "courses" } },
    sticky: true,
  },
  logos: {
    tone: "default",
    spacing: "sm",
    heading: "Our students work at",
    items: [
      { name: "Infosys", image: NO_IMAGE },
      { name: "TCS", image: NO_IMAGE },
      { name: "Flipkart", image: NO_IMAGE },
      { name: "Zomato", image: NO_IMAGE },
      { name: "Razorpay", image: NO_IMAGE },
    ],
  },
  stats: {
    tone: "default",
    spacing: "md",
    heading: "",
    intro: "",
    items: [
      { value: "12,000+", label: "Students taught" },
      { value: "4.8★", label: "Average rating" },
      { value: "150+", label: "Lessons" },
      { value: "92%", label: "Finish their course" },
    ],
  },
  pricing: {
    tone: "muted",
    spacing: "lg",
    heading: "Choose how you learn",
    intro: "Pay once, learn for life. Prices include GST.",
    plans: [
      {
        name: "Course",
        price: "₹1,999",
        compareAt: "₹3,999",
        period: "one-time",
        features:
          "Every lesson\nPractice exercises\nCertificate when you finish",
        button: { label: "Buy the course", link: { kind: "courses" } },
        highlight: false,
        badge: "",
      },
      {
        name: "Course + mentoring",
        price: "₹4,999",
        compareAt: "",
        period: "one-time",
        features:
          "Everything in Course\nWeekly live doubt classes\nResume and interview review",
        button: { label: "Join with mentoring", link: { kind: "courses" } },
        highlight: true,
        badge: "Most popular",
      },
    ],
    note: "30-day refund if it isn't for you.",
  },
  about: {
    tone: "default",
    spacing: "lg",
    eyebrow: "Your teacher",
    heading: "Hi, I'm your instructor",
    text: "I've spent years doing this work and teaching it. Here you learn what actually matters, in the order that makes it click.",
    image: NO_IMAGE,
    facts: [{ text: "10+ years experience" }, { text: "5,000+ students" }],
    button: { label: "", link: NO_LINK },
  },
  countdown: {
    tone: "brand",
    spacing: "sm",
    heading: "Launch offer ends soon",
    text: "Join before the timer ends to get the lower price.",
    mode: "evergreen",
    endsAt: "",
    hours: 48,
    button: { label: "Join now", link: { kind: "courses" } },
    endedText: "This offer has ended.",
  },
  guarantee: {
    tone: "default",
    spacing: "md",
    badge: "30-day money-back guarantee",
    heading: "Try it without risk",
    text: "If the course isn't right for you, ask for a refund within 30 days and get every rupee back. No questions asked.",
    items: [
      { mark: "🔒", text: "Secure payment by Razorpay" },
      { mark: "🎓", text: "Certificate when you finish" },
      { mark: "♾️", text: "Lifetime access" },
    ],
  },
  video: {
    tone: "default",
    spacing: "lg",
    heading: "See how it works",
    text: "A two-minute look inside the course.",
    url: "",
    poster: NO_IMAGE,
    button: { label: "", link: NO_LINK },
  },
  gallery: {
    tone: "default",
    spacing: "md",
    heading: "Inside the course",
    items: [],
  },
  text: {
    tone: "default",
    spacing: "md",
    heading: "",
    body: "Write anything here.\n\nLeave an empty line between paragraphs.",
  },
  instructor: {
    tone: "default",
    spacing: "md",
    name: "Your name",
    role: "What you do, and for how long",
    bio: "A few lines on who you are, what you have built and why you teach it.",
    photo: NO_IMAGE,
    stats: [
      { value: "10+", label: "years of practice" },
      { value: "5,000+", label: "students" },
    ],
    button: { label: "", link: NO_LINK },
  },
  social: {
    tone: "muted",
    spacing: "sm",
    heading: "Follow along",
    items: [
      {
        network: "youtube",
        label: "",
        link: { kind: "url", href: "https://www.youtube.com/" },
      },
      {
        network: "instagram",
        label: "",
        link: { kind: "url", href: "https://www.instagram.com/" },
      },
    ],
  },
  richtext: {
    tone: "default",
    spacing: "md",
    heading: "A few words",
    blocks: [
      {
        kind: "paragraph",
        text: "Write as much as you like here. Use **bold**, *italic* and [links](https://example.com) with these marks.",
      },
      { kind: "list", text: "One point per line\nAnother point" },
    ],
  },
  columns: {
    tone: "default",
    spacing: "md",
    heading: "",
    intro: "",
    columns: [
      {
        elements: [
          {
            kind: "heading",
            text: "Learn by doing",
            image: NO_IMAGE,
            button: { label: "", link: NO_LINK },
            url: "",
            ratio: "auto",
            size: "md",
          },
          {
            kind: "text",
            text: "Each lesson ends with something you build yourself.",
            image: NO_IMAGE,
            button: { label: "", link: NO_LINK },
            url: "",
            ratio: "auto",
            size: "md",
          },
        ],
      },
      {
        elements: [
          {
            kind: "list",
            text: "Short videos\nReal projects\nHelp when you are stuck",
            image: NO_IMAGE,
            button: { label: "", link: NO_LINK },
            url: "",
            ratio: "auto",
            size: "md",
          },
        ],
      },
    ],
  },
  buybar: {
    tone: "inverse",
    spacing: "sm",
    animation: "none",
    title: "Your course",
    price: "₹1,999",
    compareAt: "",
    button: { label: "Buy now", link: { kind: "courses" } },
  },
};

let idCounter = 0;

/** A short id, unique within a page. */
export function newSectionId(): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `s${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** A short id for an item in a section's list, unique within that list. */
export function newItemId(): string {
  return `i${newSectionId().slice(1)}`;
}

/**
 * The same settings, with a fresh id on every list item that has none: a
 * new or pasted section, or one copied from a template.
 */
export function withItemIds<Settings extends object>(
  settings: Settings,
): Settings {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    result[key] = Array.isArray(value)
      ? value.map((item: unknown) =>
          typeof item === "object" && item !== null
            ? withItemIds({
                ...(typeof (item as { id?: unknown }).id === "string"
                  ? {}
                  : { id: newItemId() }),
                ...item,
              })
            : item,
        )
      : value;
  }
  return result as Settings;
}

/** A new section with its default words and the theme's default layout. */
export function newSection<Type extends SiteSectionType>(
  type: Type,
  themeId: SiteThemeId,
  overrides: Partial<SectionDefaultSettings<Type>> = {},
): SiteSection {
  return {
    id: newSectionId(),
    type,
    layout:
      SITE_THEMES[themeId].defaultLayouts[type] ??
      SITE_SECTION_LAYOUTS[type][0],
    settings: withItemIds(
      structuredClone({ ...SECTION_DEFAULTS[type], ...overrides }),
    ),
  } as unknown as SiteSection;
}

/** The sections each kind of page starts with. */
export function pageTemplate(
  type: SitePageType,
  title: string,
  themeId: SiteThemeId,
): SitePageDocument {
  const seo = { title, description: "" };
  const sections: SiteSection[] = (() => {
    switch (type) {
      case "home":
        return [
          newSection("hero", themeId),
          newSection("features", themeId),
          newSection("courses", themeId),
          newSection("testimonials", themeId),
          newSection("faq", themeId),
          newSection("cta", themeId),
          newSection("footer", themeId),
        ];
      case "landing":
        return [
          newSection("hero", themeId, { heading: title }),
          newSection("features", themeId),
          newSection("testimonials", themeId),
          newSection("faq", themeId),
          newSection("cta", themeId),
          newSection("footer", themeId),
        ];
      case "link_in_bio":
        return [
          newSection("links", themeId, { name: title }),
          newSection("footer", themeId, { tone: "default" }),
        ];
      case "blank":
        return [];
    }
  })();
  return { schemaVersion: SITE_PAGE_SCHEMA_VERSION, seo, sections };
}
