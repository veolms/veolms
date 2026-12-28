/**
 * The home page an academy shows to signed-out visitors, as its admin
 * configures it.
 *
 * This file deliberately has no dependencies: the web app's public home page
 * imports the defaults from here (`@veolms/contracts/home-page-defaults`)
 * without pulling the validation schemas into its first-load bundle. The
 * schemas that validate these shapes live in `home.ts`.
 */

export const HOME_PAGE_HIGHLIGHT_COUNT = 4;
/** How many courses a home page row can show at its widest. */
export const HOME_PAGE_COURSES_PER_SECTION = 4;
/** A row never shows more, so a hand-picked list never needs more. */
export const HOME_PAGE_MAX_SELECTED_COURSES = HOME_PAGE_COURSES_PER_SECTION;
/** How many comments the home page holds, shown a page at a time. */
export const HOME_PAGE_DISCUSSION_COUNT = 36;
export const HOME_PAGE_DISCUSSIONS_PER_PAGE = 6;
/**
 * Comments an admin can list. Settings with more than an older API allows
 * fail its parse and fall back to the defaults, so deploy before adding more.
 */
export const HOME_PAGE_MAX_PINNED_DISCUSSIONS = 200;
export const HOME_PAGE_MAX_HIDDEN_DISCUSSIONS = 200;

/**
 * The lesson that plays on the laptop in the hero picture until an admin
 * chooses another video (`HomePageSettings.heroVideo`).
 */
export const HOME_PAGE_HERO_LESSON = {
  courseSlug: "fundamentals-of-backend-and-nodejs",
  lessonNumber: 1,
} as const;

export interface HomePageHero {
  /** A short line above the headline, such as "Welcome to …". May be empty. */
  eyebrow: string;
  headline: string;
  /** The second headline line, shown in the accent colour. May be empty. */
  highlightedHeadline: string;
  description: string;
  primaryActionLabel: string;
  /** Scrolls to the free courses. Empty hides the action. */
  secondaryActionLabel: string;
}

export interface HomePageHighlight {
  title: string;
  description: string;
}

export interface HomePageHighlights {
  visible: boolean;
  items: HomePageHighlight[];
}

export interface HomePageCourseSection {
  visible: boolean;
  title: string;
  subtitle: string;
  /** `automatic` ranks courses by enrolments; `manual` shows `courseIds`. */
  selection: "automatic" | "manual";
  courseIds: string[];
}

export interface HomePageDiscussionSection {
  visible: boolean;
  title: string;
  /** Shown first, in this order. */
  pinnedThreadIds: string[];
  /** Never shown on the home page. */
  hiddenThreadIds: string[];
}

/**
 * What the laptop in the hero picture plays: the built-in lesson
 * (`HOME_PAGE_HERO_LESSON`), a lesson video of a published course, or a
 * video uploaded for the home page alone.
 */
export type HomePageHeroVideo =
  | { source: "default" }
  | { source: "lesson"; courseId: string; lessonId: string }
  | { source: "upload"; mediaId: string; fileName: string };

/**
 * A festive greeting and offer. While it is on, the home
 * hero shows `greeting` and `message` in place of its quote, for visitors and
 * signed-in learners alike, and the sidebar offers `couponCode` (left out
 * when the code is empty) with `couponNote` under it (such as "Up to 50%
 * off"). Everything here is an admin's to set; nothing is shown by default.
 */
export interface HomePageFestive {
  enabled: boolean;
  /** Which festival's decorations stand beside the greeting and the offer. */
  theme: HomePageFestiveTheme;
  /** The year New Year's decorations welcome; null for the coming one. */
  year: number | null;
  greeting: string;
  message: string;
  couponCode: string;
  couponNote: string;
  /**
   * How the greeting and message line up where the hero stacks them (a
   * phone, a narrow window): centred, or along the headline's left edge.
   * Beside the picture they always follow the headline.
   */
  align: HomePageFestiveAlign;
}

export const HOME_PAGE_FESTIVE_THEMES = [
  "diwali",
  "christmas",
  "new-year",
] as const;
export type HomePageFestiveTheme = (typeof HOME_PAGE_FESTIVE_THEMES)[number];

/** The years New Year's decorations can welcome: a clock is their zero. */
export const HOME_PAGE_FESTIVE_MIN_YEAR = 2000;
export const HOME_PAGE_FESTIVE_MAX_YEAR = 2099;

export const HOME_PAGE_FESTIVE_ALIGNS = ["center", "start"] as const;
export type HomePageFestiveAlign = (typeof HOME_PAGE_FESTIVE_ALIGNS)[number];

/** The home page in search results and the browser tab. Either may be empty. */
export interface HomePageSearch {
  title: string;
  description: string;
}

/** As much as search results show, with some room. */
export const HOME_PAGE_SEARCH_LIMITS = { title: 70, description: 200 } as const;

export interface HomePageSettings {
  hero: HomePageHero;
  heroVideo: HomePageHeroVideo;
  festive: HomePageFestive;
  highlights: HomePageHighlights;
  popularCourses: HomePageCourseSection;
  freeCourses: HomePageCourseSection;
  discussions: HomePageDiscussionSection;
  /**
   * Absent while neither is set, and from a sender that does not know it:
   * then what is saved stays.
   */
  search?: HomePageSearch | undefined;
}

export const DEFAULT_HOME_PAGE_SETTINGS: HomePageSettings = {
  hero: {
    // The API adds "to <the academy's name>" until an admin saves the page.
    eyebrow: "Welcome",
    headline: "Learn In Depth.",
    highlightedHeadline: "Build With Confidence.",
    description:
      "Go deep enough and you stop chasing possibilities. You create them.",
    primaryActionLabel: "Explore Courses",
    secondaryActionLabel: "Watch Free Courses",
  },
  heroVideo: { source: "default" },
  // Off and empty until an admin sets a festival up.
  festive: {
    enabled: false,
    theme: "diwali",
    year: null,
    greeting: "",
    message: "",
    couponCode: "",
    couponNote: "",
    align: "center",
  },
  highlights: {
    visible: true,
    items: [
      { title: "In-depth", description: "Go beyond the basics." },
      { title: "Practical", description: "Hands-on exercises." },
      { title: "Foundations", description: "Build solid concepts." },
      { title: "Confidence", description: "Build real projects." },
    ],
  },
  popularCourses: {
    visible: true,
    title: "Popular Courses",
    subtitle: "Most loved by our learners.",
    selection: "automatic",
    courseIds: [],
  },
  freeCourses: {
    visible: true,
    title: "Learn for Free",
    subtitle: "Start learning right away. No payment required.",
    selection: "automatic",
    courseIds: [],
  },
  discussions: {
    visible: true,
    title: "What Students Say",
    pinnedThreadIds: [],
    hiddenThreadIds: [],
  },
};
