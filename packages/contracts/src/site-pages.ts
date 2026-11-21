import { z } from "zod";
import { SITE_MOTION_LEVELS, SITE_THEME_IDS } from "./site-themes.ts";

/**
 * The website builder (creator-features/40-page-builder-and-themes-plan.md,
 * Website Builder PRD).
 *
 * A page is a list of ready sections. Each section has a type, one of that
 * type's layouts, and settings that name roles (`tone: "accent"`,
 * `spacing: "lg"`), never colours or fonts, so a theme can change the whole
 * look without touching the words. Links are typed references (a course, a
 * page) so they survive a slug change. Text is plain: the renderer escapes
 * every character, and raw HTML is never stored.
 *
 * Every section is described once and checked two ways:
 * - as a draft (`sitePageDraftSchema`): shapes and limits only, so a page
 *   that is still being written (an empty headline, a half-typed address)
 *   is saved anyway and no work is lost;
 * - for publishing (`sitePageDocumentSchema`): everything a visitor will
 *   see must be there and every address must be one a browser may follow.
 *
 * Version 2 gives every item in a section's lists (FAQ entries, features,
 * plans, gallery pictures) an `id`, so the editor can change one item by
 * its id however the list is reordered meanwhile. Older pages are upgraded
 * when read (`readStoredSitePage`).
 */

export const SITE_PAGE_SCHEMA_VERSION = 2;
export const SITE_PAGE_MAX_SECTIONS = 25;

// --- Shared pieces --------------------------------------------------------

/**
 * A section's colour scheme: the page, a soft surface, a tint of the
 * accent, the full brand colour, or dark.
 */
export const SITE_TONES = [
  "default",
  "muted",
  "accent",
  "brand",
  "inverse",
] as const;
export type SiteTone = (typeof SITE_TONES)[number];
export const SITE_SPACINGS = ["sm", "md", "lg"] as const;
export type SiteSpacing = (typeof SITE_SPACINGS)[number];

const text = (max: number) => z.string().trim().max(max);

/**
 * An address the visitor's browser may follow: https, http, mailto, tel, or
 * a path on this site, or a section of the same page (`#pricing`). Anything
 * else (`javascript:`, `data:`, `//host`) is refused, because the page
 * renders it as an `href`.
 */
export const SITE_SAFE_HREF =
  /^(?:https?:\/\/[^\s<>"']+|mailto:[^\s<>"']+|tel:\+?[0-9 ()-]{3,30}|\/(?!\/)[^\s<>"']*|#[a-z][a-z0-9-]{0,39})$/u;

/** Schemes no draft may hold, even half-typed. */
const UNSAFE_SCHEME = /^\s*(?:javascript|data|vbscript|file|blob)\s*:/iu;

export const siteHrefSchema = z
  .string()
  .trim()
  .max(2000)
  .regex(SITE_SAFE_HREF, "Use a web address that starts with https://");

/**
 * A draft may hold an address that is still being typed (`https://`,
 * `www.example.com`), never one that could run script. The renderer checks
 * every address again before it writes it, so a half-typed one shows as
 * nothing until it is finished.
 */
const siteDraftHrefSchema = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => !UNSAFE_SCHEME.test(value), {
    message: "This kind of address isn't allowed",
  });

/** A list item's own name, kept when the list is reordered. */
export const siteItemIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/u);

/** How a section comes into view as the visitor scrolls to it. */
export const SITE_ANIMATIONS = [
  "none",
  "fade",
  "fade-up",
  "zoom",
  "slide-left",
  "slide-right",
  "blur",
] as const;
export type SiteAnimation = (typeof SITE_ANIMATIONS)[number];

/** Where a section is left out. */
export const SITE_HIDE_ON = ["none", "phone", "desktop"] as const;
export type SiteHideOn = (typeof SITE_HIDE_ON)[number];

// --- A section's design, beyond its colour scheme and spacing ------------
//
// All optional: left out, the theme decides, so pages made before these
// existed look exactly as they did. Every value is a step or a name, never
// a free size; the one free colour is checked as #rrggbb.

/** Space above or below a section, in steps. */
export const SITE_STEPS = ["none", "sm", "md", "lg", "xl"] as const;
export type SiteStep = (typeof SITE_STEPS)[number];
export const SITE_WIDTHS = ["narrow", "normal", "wide", "full"] as const;
export const SITE_ALIGNS = ["start", "center"] as const;
export const SITE_SECTION_CARDS = [
  "flat",
  "bordered",
  "elevated",
  "glass",
] as const;
export const SITE_DIVIDERS = ["wave", "tilt", "curve"] as const;
export const SITE_HOVERS = ["none", "lift", "zoom", "glow"] as const;
export const SITE_DELAYS = [0, 100, 200, 300] as const;
export const SITE_OVERLAYS = [0, 20, 40, 60, 80] as const;
/** Ready gradients, drawn from the theme's own colours. */
export const SITE_GRADIENTS = [1, 2, 3, 4, 5, 6] as const;
/** Sample pictures templates start with (site-render/samples.ts). */
export const SITE_SAMPLE_IMAGES = [
  "portrait",
  "teacher-woman",
  "teacher-woman-2",
  "teacher-man",
  "learner",
  "device",
  "workspace",
  "guide",
  "team",
  "video",
] as const;
export type SiteSampleImage = (typeof SITE_SAMPLE_IMAGES)[number];
/** Sample photos of real people: a page can't be published with them. */
export const SITE_SAMPLE_PORTRAITS: ReadonlySet<SiteSampleImage> = new Set([
  "teacher-woman",
  "teacher-woman-2",
  "teacher-man",
]);

/** Directions a creator's own gradient can run, in degrees. */
export const SITE_GRADIENT_ANGLES = [
  0, 45, 90, 135, 180, 225, 270, 315,
] as const;
export const SITE_GRADIENT_SHAPES = ["linear", "radial"] as const;
/** How strongly a glow background shows. */
export const SITE_GLOW_STRENGTHS = ["soft", "strong"] as const;
/** How much a background picture is blurred, in pixels. */
export const SITE_BLURS = [0, 4, 8, 16] as const;
export const SITE_HEADING_SCALES = ["sm", "md", "lg"] as const;
export const SITE_COLUMN_COUNTS = [1, 2, 3, 4] as const;
export const SITE_HEX_COLOUR = /^#[0-9a-f]{6}$/u;

/** Words that make a section's own link name: `/page#pricing`. */
export const siteAnchorSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9-]*$/u, "Use lowercase letters, numbers and hyphens");

/** The picture a section can sit on, with a dark veil to keep words readable. */
const backgroundImageShape = {
  kind: z.literal("image"),
  overlay: z.union(SITE_OVERLAYS.map((value) => z.literal(value))),
  /** Blurs the picture, so words on it read easily. */
  blur: z.union(SITE_BLURS.map((value) => z.literal(value))).optional(),
};

const hexColour = z.string().trim().toLowerCase().regex(SITE_HEX_COLOUR);

/** A creator's own gradient between two colours. */
const backgroundBlendSchema = z.strictObject({
  kind: z.literal("blend"),
  from: hexColour,
  to: hexColour,
  angle: z.union(SITE_GRADIENT_ANGLES.map((value) => z.literal(value))),
  shape: z.enum(SITE_GRADIENT_SHAPES),
});

/** Soft blurred blobs of colour over a base colour (a "mesh" look). */
const backgroundGlowSchema = z.strictObject({
  kind: z.literal("glow"),
  base: hexColour,
  colours: z.array(hexColour).min(1).max(3),
  strength: z.enum(SITE_GLOW_STRENGTHS),
});

/** What can differ on a tablet or a phone; everything else is the same. */
export const siteDeviceOverrideSchema = z.strictObject({
  hidden: z.boolean().optional(),
  spacingTop: z.enum(SITE_STEPS).optional(),
  spacingBottom: z.enum(SITE_STEPS).optional(),
  align: z.enum(SITE_ALIGNS).optional(),
  columns: z
    .union(SITE_COLUMN_COUNTS.map((value) => z.literal(value)))
    .optional(),
  headingScale: z.enum(SITE_HEADING_SCALES).optional(),
});
export type SiteDeviceOverride = z.infer<typeof siteDeviceOverrideSchema>;

export const siteSectionResponsiveSchema = z.strictObject({
  tablet: siteDeviceOverrideSchema.optional(),
  phone: siteDeviceOverrideSchema.optional(),
});
export type SiteSectionResponsive = z.infer<typeof siteSectionResponsiveSchema>;

export const SITE_SECTION_LAYOUTS = {
  hero: [
    "centered",
    "split",
    "banner",
    "gradient",
    "editorial",
    "spotlight",
    "poster",
    "wordmark",
    "chips",
  ],
  features: [
    "grid",
    "list",
    "cards",
    "bento",
    "steps",
    "checklist",
    "stack",
    "index",
  ],
  courses: ["grid", "list", "row"],
  testimonials: ["grid", "spotlight", "wall", "marquee"],
  faq: ["accordion", "columns", "split", "chat"],
  cta: ["banner", "card", "split", "gradient"],
  links: ["stack", "pills"],
  footer: ["simple", "columns", "wordmark"],
  header: ["classic", "centered", "minimal"],
  logos: ["grid", "marquee"],
  stats: ["inline", "cards", "band", "strip", "stairs"],
  pricing: ["cards", "single", "lifted", "receipt"],
  about: ["left", "right", "centered"],
  countdown: ["banner", "boxes"],
  guarantee: ["badge", "row"],
  video: ["wide", "split"],
  gallery: ["grid", "masonry", "row"],
  text: ["narrow", "columns"],
  buybar: ["bar"],
  instructor: ["card", "left", "right"],
  social: ["row", "cards"],
  richtext: ["narrow", "wide"],
  columns: ["equal", "wide-left", "wide-right", "sidebar"],
} as const;

/** Places a social link can point to; the address is the creator's. */
export const SITE_SOCIAL_NETWORKS = [
  "youtube",
  "instagram",
  "x",
  "linkedin",
  "facebook",
  "whatsapp",
  "telegram",
  "github",
  "website",
  "email",
] as const;

/** A block of rich text: words with **bold**, *italic* and [links](url). */
export const SITE_RICH_BLOCKS = [
  "paragraph",
  "heading",
  "list",
  "quote",
] as const;

/** What one element of a Columns section is. */
export const SITE_ELEMENT_KINDS = [
  "heading",
  "text",
  "image",
  "button",
  "list",
  "video",
  "divider",
  "spacer",
] as const;

export type SiteSectionType = keyof typeof SITE_SECTION_LAYOUTS;
export const SITE_SECTION_TYPES = Object.keys(
  SITE_SECTION_LAYOUTS,
) as SiteSectionType[];
export type SiteSectionLayout<Type extends SiteSectionType> =
  (typeof SITE_SECTION_LAYOUTS)[Type][number];

// --- Sections, described once for drafts and for publishing ----------------

type CheckMode = "draft" | "publish";

function sectionSchemas(mode: CheckMode) {
  const draft = mode === "draft";
  /** Words a visitor must see: may be empty only while drafting. */
  const requiredText = (max: number) =>
    draft ? text(max) : z.string().trim().min(1).max(max);
  const href = draft ? siteDraftHrefSchema : siteHrefSchema;

  const link = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("none") }),
    z.strictObject({ kind: z.literal("url"), href }),
    z.strictObject({ kind: z.literal("course"), courseId: z.uuid() }),
    z.strictObject({ kind: z.literal("page"), pageId: z.uuid() }),
    /** The academy's course catalogue. */
    z.strictObject({ kind: z.literal("courses") }),
  ]);
  const buttonShape = { label: text(60), link };
  const button = z.strictObject(buttonShape);
  /**
   * An image by address, with words for people who can't see it. Our own
   * uploads also name their media asset and natural size, so a live page
   * can offer smaller copies to small screens (`srcset`).
   */
  const image = z
    .strictObject({
      src: z.union([z.literal(""), href]),
      alt: text(200),
      assetId: z.uuid().optional(),
      width: z.number().int().positive().max(20_000).optional(),
      height: z.number().int().positive().max(20_000).optional(),
      /** A sample picture shown until one is added. */
      sample: z.enum(SITE_SAMPLE_IMAGES).optional(),
    })
    .refine(
      // A stranger's portrait must not go live as if it were the teacher.
      (value) =>
        draft ||
        value.src !== "" ||
        !value.sample ||
        !SITE_SAMPLE_PORTRAITS.has(value.sample),
      { path: ["sample"], message: "replace the sample photo with your own" },
    );
  /** A list of items, each with its own id. */
  const items = <Shape extends z.core.$ZodLooseShape>(
    shape: Shape,
    max: number,
  ) => z.array(z.strictObject({ id: siteItemIdSchema, ...shape })).max(max);

  const sectionStyle = z.strictObject({
    width: z.enum(SITE_WIDTHS).optional(),
    align: z.enum(SITE_ALIGNS).optional(),
    spacingTop: z.enum(SITE_STEPS).optional(),
    spacingBottom: z.enum(SITE_STEPS).optional(),
    background: z
      .discriminatedUnion("kind", [
        z.strictObject({
          kind: z.literal("gradient"),
          preset: z.union(SITE_GRADIENTS.map((value) => z.literal(value))),
        }),
        z.strictObject({ ...backgroundImageShape, image }),
        z.strictObject({
          kind: z.literal("colour"),
          value: hexColour,
        }),
        backgroundBlendSchema,
        backgroundGlowSchema,
      ])
      .optional(),
    card: z.enum(SITE_SECTION_CARDS).optional(),
    dividerTop: z.enum(SITE_DIVIDERS).optional(),
    dividerBottom: z.enum(SITE_DIVIDERS).optional(),
    /** What shows beyond a shaped edge; absent: the page background. */
    dividerTopColour: hexColour.optional(),
    dividerBottomColour: hexColour.optional(),
    /** The section's own text colour; absent: the colours above choose. */
    textColour: hexColour.optional(),
    hover: z.enum(SITE_HOVERS).optional(),
    animationDelay: z
      .union(SITE_DELAYS.map((value) => z.literal(value)))
      .optional(),
    anchor: siteAnchorSchema.optional(),
  });

  const look = {
    tone: z.enum(SITE_TONES),
    spacing: z.enum(SITE_SPACINGS),
    /** Left out: the theme's motion level decides. */
    animation: z.enum(SITE_ANIMATIONS).optional(),
    hideOn: z.enum(SITE_HIDE_ON).optional(),
  };

  const settings = {
    hero: z.strictObject({
      ...look,
      eyebrow: text(80),
      heading: requiredText(140),
      subheading: text(400),
      image,
      primary: button,
      secondary: button,
      /**
       * Short proof lines ("★ 4.9 from 2,300 students") that some designs
       * float beside the picture or set along the bottom.
       */
      badges: items({ text: requiredText(60) }, 4).optional(),
      /** One giant word set across the page (the "Big word" design). */
      bigWord: text(24).optional(),
    }),
    features: z.strictObject({
      ...look,
      heading: text(140),
      intro: text(400),
      items: items(
        {
          /** One emoji or a short mark shown above the title. */
          mark: text(8),
          title: requiredText(100),
          text: text(400),
        },
        12,
      ),
    }),
    courses: z.strictObject({
      ...look,
      heading: text(140),
      intro: text(400),
      /** "latest": the newest published courses; "picked": these, in order. */
      source: z.enum(["latest", "picked"]),
      courseIds: z.array(z.uuid()).max(12),
      limit: z.number().int().min(1).max(12),
      showPrice: z.boolean(),
    }),
    testimonials: z.strictObject({
      ...look,
      heading: text(140),
      /**
       * Shown only once the creator says these are real students' words
       * (India's rules on fake reviews), as on the course sales page.
       */
      confirmedReal: z.boolean(),
      items: items(
        {
          quote: requiredText(600),
          name: requiredText(80),
          detail: text(120),
        },
        12,
      ),
    }),
    faq: z.strictObject({
      ...look,
      heading: text(140),
      items: items(
        {
          question: requiredText(200),
          answer: requiredText(1500),
        },
        30,
      ),
    }),
    cta: z.strictObject({
      ...look,
      heading: requiredText(140),
      text: text(400),
      button,
    }),
    links: z.strictObject({
      ...look,
      name: text(80),
      bio: text(300),
      image,
      items: items(buttonShape, 20),
    }),
    footer: z.strictObject({
      ...look,
      tagline: text(200),
      links: items(buttonShape, 12),
      /** Links to Terms, Privacy and Refunds. */
      showLegal: z.boolean(),
    }),
    header: z.strictObject({
      ...look,
      /** Shown beside the academy's name; the name itself comes from Platform. */
      links: items(buttonShape, 6),
      button,
      /** Stays at the top of the screen while the visitor scrolls. */
      sticky: z.boolean(),
    }),
    logos: z.strictObject({
      ...look,
      heading: text(140),
      items: items(
        {
          /** Shown as words when there is no picture. */
          name: requiredText(60),
          image,
        },
        16,
      ),
    }),
    stats: z.strictObject({
      ...look,
      heading: text(140),
      intro: text(400),
      items: items(
        {
          /** "12,000+", "4.9★", "98%": counts up when it starts with a number. */
          value: requiredText(16),
          label: requiredText(80),
        },
        6,
      ),
    }),
    pricing: z.strictObject({
      ...look,
      heading: text(140),
      intro: text(400),
      plans: items(
        {
          name: requiredText(60),
          price: requiredText(24),
          /** The struck-through price, when on offer. */
          compareAt: text(24),
          /** "one-time", "per month", "incl. GST". */
          period: text(40),
          /** One point per line. */
          features: text(1200),
          button,
          /** Drawn bigger, with its badge. */
          highlight: z.boolean(),
          badge: text(30),
        },
        4,
      ),
      /** Under the plans: "30-day refund", "EMI available". */
      note: text(200),
    }),
    about: z.strictObject({
      ...look,
      eyebrow: text(80),
      heading: requiredText(140),
      text: text(1500),
      image,
      /** Short facts shown as chips: "10 years teaching", "IIT Delhi". */
      facts: items({ text: requiredText(60) }, 6),
      button,
    }),
    countdown: z.strictObject({
      ...look,
      heading: text(140),
      text: text(400),
      /**
       * "date": everyone counts down to `endsAt`; "evergreen": each visitor
       * gets `hours` from their first visit (kept in their browser).
       */
      mode: z.enum(["date", "evergreen"]),
      endsAt: z.union([z.literal(""), z.iso.datetime({ offset: true })]),
      hours: z.number().int().min(1).max(720),
      button,
      /** Shown instead of the clock once it reaches zero. */
      endedText: text(200),
    }),
    guarantee: z.strictObject({
      ...look,
      /** The seal's words: "30-day money-back guarantee". */
      badge: requiredText(60),
      heading: text(140),
      text: text(600),
      items: items(
        {
          mark: text(8),
          text: requiredText(80),
        },
        6,
      ),
    }),
    video: z.strictObject({
      ...look,
      heading: text(140),
      text: text(600),
      /** Where the video plays: YouTube, Vimeo, a free lesson. */
      url: z.union([z.literal(""), href]),
      poster: image,
      button,
    }),
    gallery: z.strictObject({
      ...look,
      heading: text(140),
      items: items(
        {
          image,
          caption: text(140),
        },
        24,
      ),
    }),
    text: z.strictObject({
      ...look,
      heading: text(140),
      /** Paragraphs split by an empty line. */
      body: text(6000),
    }),
    instructor: z.strictObject({
      ...look,
      name: requiredText(80),
      /** "Senior engineer at a bank", "Yoga teacher since 2012". */
      role: text(120),
      bio: text(1500),
      photo: image,
      stats: items(
        {
          value: requiredText(16),
          label: requiredText(60),
        },
        3,
      ),
      button,
    }),
    social: z.strictObject({
      ...look,
      heading: text(140),
      items: items(
        {
          network: z.enum(SITE_SOCIAL_NETWORKS),
          label: text(60),
          link,
        },
        10,
      ),
    }),
    richtext: z.strictObject({
      ...look,
      heading: text(140),
      blocks: items(
        {
          kind: z.enum(SITE_RICH_BLOCKS),
          /** Lists: one point per line. */
          text: text(4000),
        },
        40,
      ),
    }),
    columns: z.strictObject({
      ...look,
      heading: text(140),
      intro: text(400),
      columns: items(
        {
          elements: items(
            {
              kind: z.enum(SITE_ELEMENT_KINDS),
              /** Heading, text, list (one point per line), button words. */
              text: text(3000),
              image,
              button,
              /** Where a video plays (YouTube, Vimeo, a free lesson). */
              url: z.union([z.literal(""), href]),
              ratio: z.enum(["auto", "1:1", "4:3", "16:9"]),
              size: z.enum(["sm", "md", "lg"]),
            },
            12,
          ),
        },
        4,
      ),
    }),
    buybar: z.strictObject({
      ...look,
      /** What is for sale: "React from zero". */
      title: requiredText(80),
      price: text(24),
      compareAt: text(24),
      button,
    }),
  };

  function section<Type extends SiteSectionType, Settings extends z.ZodType>(
    type: Type,
    sectionSettings: Settings,
  ) {
    return z.strictObject({
      id: z
        .string()
        .min(1)
        .max(64)
        .regex(/^[A-Za-z0-9_-]+$/u),
      type: z.literal(type),
      layout: z.enum(SITE_SECTION_LAYOUTS[type]),
      settings: sectionSettings,
      style: sectionStyle.optional(),
      responsive: siteSectionResponsiveSchema.optional(),
    });
  }

  const sectionSchema = z.discriminatedUnion("type", [
    section("hero", settings.hero),
    section("features", settings.features),
    section("courses", settings.courses),
    section("testimonials", settings.testimonials),
    section("faq", settings.faq),
    section("cta", settings.cta),
    section("links", settings.links),
    section("footer", settings.footer),
    section("header", settings.header),
    section("logos", settings.logos),
    section("stats", settings.stats),
    section("pricing", settings.pricing),
    section("about", settings.about),
    section("countdown", settings.countdown),
    section("guarantee", settings.guarantee),
    section("video", settings.video),
    section("gallery", settings.gallery),
    section("text", settings.text),
    section("buybar", settings.buybar),
    section("instructor", settings.instructor),
    section("social", settings.social),
    section("richtext", settings.richtext),
    section("columns", settings.columns),
  ]);

  const documentSchema = z
    .strictObject({
      schemaVersion: z.literal(SITE_PAGE_SCHEMA_VERSION),
      seo: z.strictObject({
        title: text(70),
        description: text(170),
      }),
      sections: z.array(sectionSchema).max(SITE_PAGE_MAX_SECTIONS),
    })
    .superRefine((document, context) => {
      const seen = new Set<string>();
      document.sections.forEach((entry, index) => {
        if (seen.has(entry.id)) {
          context.addIssue({
            code: "custom",
            path: ["sections", index, "id"],
            message: "Each section needs its own id.",
          });
        }
        seen.add(entry.id);
      });
      const anchors = new Set<string>();
      document.sections.forEach((entry, index) => {
        const anchor = entry.style?.anchor;
        if (!anchor) return;
        if (anchors.has(anchor)) {
          context.addIssue({
            code: "custom",
            path: ["sections", index, "style", "anchor"],
            message: "Another section already uses this link name.",
          });
        }
        anchors.add(anchor);
      });
    });

  return { link, button, image, sectionStyle, sectionSchema, documentSchema };
}

const publishSchemas = sectionSchemas("publish");
const draftSchemas = sectionSchemas("draft");

export const siteLinkSchema = publishSchemas.link;
export type SiteLink = z.infer<typeof siteLinkSchema>;
export const siteButtonSchema = publishSchemas.button;
export type SiteButton = z.infer<typeof siteButtonSchema>;
export const siteImageSchema = publishSchemas.image;
export type SiteImage = z.infer<typeof siteImageSchema>;
export const siteSectionStyleSchema = publishSchemas.sectionStyle;
export type SiteSectionStyle = z.infer<typeof siteSectionStyleSchema>;

/** A section as published: complete, every address safe to follow. */
export const siteSectionSchema = publishSchemas.sectionSchema;
/** A section as saved while being written. */
export const siteDraftSectionSchema = draftSchemas.sectionSchema;
export type SiteSection = z.infer<typeof siteSectionSchema>;
export type SiteSectionOf<Type extends SiteSectionType> = Extract<
  SiteSection,
  { type: Type }
>;
export type SiteSectionSettings<Type extends SiteSectionType> =
  SiteSectionOf<Type>["settings"];

// --- The page -------------------------------------------------------------

export const sitePageSeoSchema = z.strictObject({
  title: text(70),
  description: text(170),
});

/** A page ready to publish. */
export const sitePageDocumentSchema = publishSchemas.documentSchema;
/** A page as autosaved: the same shape, with words still allowed empty. */
export const sitePageDraftSchema = draftSchemas.documentSchema;
export type SitePageDocument = z.infer<typeof sitePageDocumentSchema>;

export const SITE_PAGE_TYPES = [
  "home",
  "landing",
  "link_in_bio",
  "blank",
] as const;
export type SitePageType = (typeof SITE_PAGE_TYPES)[number];

/** Lowercase words joined by hyphens, as in `/diwali-offer`. */
export const sitePageSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u,
    "Use lowercase letters, numbers and hyphens",
  );

// --- Older pages, and what still needs fixing before publishing -----------

/** A section that could not be read, left out of the page that opened. */
export const siteUnreadableSectionSchema = z.strictObject({
  /** Where it stood in the stored page, counting from 0. */
  index: z.number().int().nonnegative(),
  type: z.string(),
  reason: z.string(),
});
export type SiteUnreadableSection = z.infer<typeof siteUnreadableSectionSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Version 1 to 2: every object in a section's lists gets an `id`. The ids
 * are worked out from the position (`item-1`, `item-2`), so reading the same
 * stored page twice gives the same ids.
 */
function upgradeSectionV1(section: unknown): unknown {
  if (!isRecord(section) || !isRecord(section.settings)) return section;
  const settings: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(section.settings)) {
    settings[key] = Array.isArray(value)
      ? value.map((item, index) =>
          isRecord(item) && typeof item.id !== "string"
            ? { id: `item-${index + 1}`, ...item }
            : item,
        )
      : value;
  }
  return { ...section, settings };
}

/**
 * Brings a stored page (or section list) up to the current version. Pure:
 * the stored copy is not changed, and a page already current is returned
 * as it is.
 */
export function upgradeSitePage(stored: unknown): unknown {
  if (!isRecord(stored)) return stored;
  const version =
    typeof stored.schemaVersion === "number" ? stored.schemaVersion : 1;
  let page: Record<string, unknown> = stored;
  if (version < 2) {
    page = {
      ...page,
      schemaVersion: 2,
      sections: Array.isArray(page.sections)
        ? page.sections.map(upgradeSectionV1)
        : page.sections,
    };
  }
  return page;
}

/**
 * A stored page as the editor can open it: upgraded, with every section
 * that still reads as a draft, and the ones that don't listed apart so the
 * page opens anyway. Search words that no longer fit are dropped.
 */
export function readStoredSitePage(stored: unknown): {
  document: SitePageDocument;
  unreadable: SiteUnreadableSection[];
} {
  const upgraded = upgradeSitePage(stored);
  const page = isRecord(upgraded) ? upgraded : {};
  const seo = sitePageSeoSchema.safeParse(page.seo);
  const sections: SiteSection[] = [];
  const unreadable: SiteUnreadableSection[] = [];
  const seen = new Set<string>();
  const storedSections = Array.isArray(page.sections) ? page.sections : [];
  storedSections.forEach((entry, index) => {
    const parsed = siteDraftSectionSchema.safeParse(entry);
    const type =
      isRecord(entry) && typeof entry.type === "string" ? entry.type : "";
    if (!parsed.success) {
      unreadable.push({
        index,
        type,
        reason: parsed.error.issues[0]?.message ?? "Unreadable",
      });
    } else if (seen.has(parsed.data.id)) {
      unreadable.push({ index, type, reason: "Repeats another section's id" });
    } else if (sections.length >= SITE_PAGE_MAX_SECTIONS) {
      unreadable.push({
        index,
        type,
        reason: "Beyond the page's last section",
      });
    } else {
      seen.add(parsed.data.id);
      sections.push(parsed.data as SiteSection);
    }
  });
  return {
    document: {
      schemaVersion: SITE_PAGE_SCHEMA_VERSION,
      seo: seo.success ? seo.data : { title: "", description: "" },
      sections,
    },
    unreadable,
  };
}

/** Plain names of the fields publishing most often asks for. */
const PROBLEM_FIELD_NAMES: Record<string, string> = {
  sample: "Picture",
  heading: "Headline",
  title: "Title",
  question: "Question",
  answer: "Answer",
  quote: "Quote",
  name: "Name",
  label: "Button text",
  href: "Web address",
  src: "Picture address",
  url: "Video address",
  badge: "Badge words",
  value: "Number",
  price: "Price",
  text: "Text",
  endsAt: "End date",
};

export interface SitePageProblem {
  /** The section to fix, or null for the page's own settings. */
  sectionId: string | null;
  /** Where, as `sections/<id>/settings/heading` or `seo/title`. */
  path: string;
  /** The field's plain name, as "Headline". */
  field: string;
  message: string;
}

/**
 * What must be fixed before the page can go live, in plain words, at most
 * `limit` of them. Empty when the page is ready to publish.
 */
export function sitePageProblems(
  document: unknown,
  limit = 20,
): SitePageProblem[] {
  const parsed = sitePageDocumentSchema.safeParse(document);
  if (parsed.success) return [];
  const sections =
    isRecord(document) && Array.isArray(document.sections)
      ? document.sections
      : [];
  return parsed.error.issues.slice(0, limit).map((issue) => {
    const [first, index, ...rest] = issue.path;
    const section =
      first === "sections" && typeof index === "number"
        ? sections[index]
        : undefined;
    const sectionId =
      isRecord(section) && typeof section.id === "string" ? section.id : null;
    const fieldKey = [...issue.path]
      .reverse()
      .find((part): part is string => typeof part === "string");
    const field = fieldKey
      ? (PROBLEM_FIELD_NAMES[fieldKey] ?? "A field")
      : "A field";
    const message =
      issue.code === "too_small"
        ? `${field} is needed`
        : issue.code === "too_big"
          ? `${field} is too long`
          : fieldKey === "href" || fieldKey === "src" || fieldKey === "url"
            ? `${field}: use one that starts with https://`
            : `${field}: ${issue.message}`;
    const path = sectionId
      ? ["sections", sectionId, ...rest].join("/")
      : issue.path.join("/");
    return { sectionId, path, field, message };
  });
}

// --- The site's look ------------------------------------------------------

export const SITE_COLOUR_MODES = ["system", "light", "dark"] as const;

/** How the whole site looks. Stored apart from every page's content. */
export const SITE_BUTTON_SHAPES = ["square", "rounded", "pill"] as const;
export const SITE_CORNERS = ["none", "sm", "md", "lg"] as const;

/**
 * The creator's own touch on any theme: a brand colour (buttons, links,
 * highlights; the words on it turn light or dark to stay readable), the
 * shape of buttons and how round corners are. Left out, the theme decides.
 */
/** Fonts a site can choose, served from our own address (site-render/fonts.ts). */
export const SITE_FONT_IDS = [
  "inter",
  "poppins",
  "plus-jakarta-sans",
  "dm-sans",
  "manrope",
  "outfit",
  "montserrat",
  "nunito",
  "space-grotesk",
  "playfair-display",
  "lora",
  "fraunces",
] as const;
export type SiteFontId = (typeof SITE_FONT_IDS)[number];

export const siteBrandSchema = z.strictObject({
  colour: z.string().trim().toLowerCase().regex(SITE_HEX_COLOUR).optional(),
  buttonShape: z.enum(SITE_BUTTON_SHAPES).optional(),
  corners: z.enum(SITE_CORNERS).optional(),
  /** Left out: the theme's own fonts. */
  headingFont: z.enum(SITE_FONT_IDS).optional(),
  bodyFont: z.enum(SITE_FONT_IDS).optional(),
});
export type SiteBrand = z.infer<typeof siteBrandSchema>;

export const siteLookSchema = z.strictObject({
  themeId: z.enum(SITE_THEME_IDS),
  /** "system" follows the visitor's phone or computer setting. */
  colourMode: z.enum(SITE_COLOUR_MODES),
  /** Left out: the theme's own motion level. */
  motion: z.enum(SITE_MOTION_LEVELS).optional(),
  brand: siteBrandSchema.optional(),
});
export type SiteLook = z.infer<typeof siteLookSchema>;

export const DEFAULT_SITE_LOOK: SiteLook = {
  themeId: "coach",
  colourMode: "system",
};

// --- Data the renderer fills sections from --------------------------------

/** A course as a course card shows it, already formatted. */
export const siteCourseCardSchema = z.strictObject({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  summary: z.string(),
  imageUrl: z.string().nullable(),
  /** Smaller copies of the picture, for `srcset`. */
  imageSrcSet: z
    .array(
      z.strictObject({ url: z.string(), width: z.number().int().positive() }),
    )
    .optional(),
  /** "Free", "₹4,999", or null when prices are hidden. */
  priceLabel: z.string().nullable(),
  /** The struck-through price, when on sale. */
  compareAtLabel: z.string().nullable(),
  lessons: z.number().int().nonnegative(),
});
export type SiteCourseCard = z.infer<typeof siteCourseCardSchema>;

// --- API ------------------------------------------------------------------

export const SITE_PAGE_STATUSES = ["draft", "published", "changed"] as const;

export const sitePageSummarySchema = z.strictObject({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  type: z.enum(SITE_PAGE_TYPES),
  /**
   * draft: never published or taken down; published: live and the same as
   * the draft; changed: live, with unpublished edits in the draft.
   */
  status: z.enum(SITE_PAGE_STATUSES),
  updatedAt: z.iso.datetime(),
  publishedAt: z.iso.datetime().nullable(),
  /** Where visitors read the live page, relative to the API base. */
  livePath: z.string().nullable(),
});
export type SitePageSummary = z.infer<typeof sitePageSummarySchema>;

export const siteOverviewResponseSchema = z.strictObject({
  look: siteLookSchema,
  /** The look before the last change, while it can still be undone. */
  previousLook: siteLookSchema.nullable(),
  pages: z.array(sitePageSummarySchema),
});
export type SiteOverviewResponse = z.infer<typeof siteOverviewResponseSchema>;

export const createSitePageRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  slug: sitePageSlugSchema,
  type: z.enum(SITE_PAGE_TYPES),
  /** A page template to start from; without one, the type's starter. */
  templateId: z
    .string()
    .regex(/^[a-z0-9-]{1,60}$/u)
    .optional(),
});
export type CreateSitePageRequest = z.infer<typeof createSitePageRequestSchema>;

/** A page in Recently deleted, restorable until `restorableUntil`. */
export const siteDeletedPageSchema = sitePageSummarySchema.extend({
  deletedAt: z.iso.datetime(),
  restorableUntil: z.iso.datetime(),
});
export type SiteDeletedPage = z.infer<typeof siteDeletedPageSchema>;

export const siteDeletedPagesResponseSchema = z.strictObject({
  pages: z.array(siteDeletedPageSchema),
});
export type SiteDeletedPagesResponse = z.infer<
  typeof siteDeletedPagesResponseSchema
>;

export const updateSitePageRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(120).optional(),
  slug: sitePageSlugSchema.optional(),
});
export type UpdateSitePageRequest = z.infer<typeof updateSitePageRequestSchema>;

/** A draft revision: 1 when the page is made, one more on every save. */
export const siteDraftRevisionSchema = z.number().int().positive();

export const saveSitePageDraftRequestSchema = z.strictObject({
  document: sitePageDraftSchema,
  /**
   * The draft revision this edit started from. When the draft was saved
   * since (another tab, another person), the save is refused with 409
   * instead of overwriting it; the client then reads the page again.
   */
  baseRevision: siteDraftRevisionSchema.optional(),
  /**
   * From older clients only: the draft's `draftUpdatedAt` this edit
   * started from. One of the two is needed.
   */
  baseUpdatedAt: z.iso.datetime().nullable().optional(),
});
export type SaveSitePageDraftRequest = z.infer<
  typeof saveSitePageDraftRequestSchema
>;

export const publishSitePageRequestSchema = z.strictObject({
  /**
   * The draft revision the person saw. Left out, the draft as stored is
   * published; given and older than the stored one, publishing is refused.
   */
  baseRevision: siteDraftRevisionSchema.optional(),
});
export type PublishSitePageRequest = z.infer<
  typeof publishSitePageRequestSchema
>;

export const sitePageVersionSchema = z.strictObject({
  id: z.uuid(),
  number: z.number().int().positive(),
  publishedAt: z.iso.datetime(),
  isLive: z.boolean(),
});
export type SitePageVersion = z.infer<typeof sitePageVersionSchema>;

export const sitePageResponseSchema = z.strictObject({
  page: sitePageSummarySchema,
  /** The draft: may still have empty fields (see `sitePageProblems`). */
  document: sitePageDraftSchema,
  draftUpdatedAt: z.iso.datetime(),
  draftRevision: siteDraftRevisionSchema,
  versions: z.array(sitePageVersionSchema),
  /** Sections of the stored page that could not be read and were left out. */
  unreadable: z.array(siteUnreadableSectionSchema),
});
export type SitePageResponse = z.infer<typeof sitePageResponseSchema>;

export const siteCourseCardsResponseSchema = z.strictObject({
  courses: z.array(siteCourseCardSchema),
});
export type SiteCourseCardsResponse = z.infer<
  typeof siteCourseCardsResponseSchema
>;
