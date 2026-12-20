import { z } from "zod";

/**
 * The lines of a course's "This course includes" card: what a learner gets
 * with it, each with an icon and a colour. A new course starts with none:
 * its editor picks lines from the ready-made options
 * (`DEFAULT_COURSE_INCLUDES`, `SUGGESTED_COURSE_INCLUDES`) and their own
 * options, then can change, reorder and remove them.
 */

/** The icons a line can carry; the web app maps each key to its glyph. */
export const COURSE_INCLUDE_ICONS = [
  "calendar-check",
  "monitor-play",
  "certificate",
  "chats-circle",
  "devices",
  "check-circle",
  "download-simple",
  "code",
  "rocket",
  "puzzle-piece",
  "infinity",
  "users-three",
  "briefcase",
  "headset",
  "trophy",
  "lightning",
  "target",
  "star",
  "book-open",
  "file-text",
  "folder-open",
  "clock",
  "chart-line-up",
  "shield-check",
  "gift",
  "video-camera",
  "terminal-window",
  "graduation-cap",
  "medal",
  "lifebuoy",
] as const;

export type CourseIncludeIcon = (typeof COURSE_INCLUDE_ICONS)[number];

export const courseIncludeIconSchema = z.enum(COURSE_INCLUDE_ICONS);

/** A colour as `#rrggbb`. */
export const courseIncludeColorSchema = z
  .string()
  .regex(/^#[0-9a-f]{6}$/iu, "Use a colour like #5da9ff.");

/**
 * - `custom`: the editor's own words.
 * - `video`: how much video the course has, written from its curriculum
 *   (length, sections, lessons) so it is always right; its icon and colour
 *   are the editor's.
 * - `access`: how long the course stays with a learner, its title written
 *   from the course's access rule ("2 years of access", "Lifetime access")
 *   so it never disagrees with it; the line under it, the icon and the
 *   colour are the editor's.
 */
export const courseIncludeKindSchema = z.enum(["custom", "video", "access"]);
export type CourseIncludeKind = z.infer<typeof courseIncludeKindSchema>;

/**
 * Colours that sit well together on light and dark pages. A new line takes
 * the first one no other line uses.
 */
export const COURSE_INCLUDE_PALETTE = [
  "#5da9ff",
  "#f472b6",
  "#fbbf24",
  "#4ade80",
  "#a16cff",
  "#2dd4bf",
  "#fb923c",
  "#f87171",
  "#38bdf8",
  "#c084fc",
  "#a3e635",
  "#e879f9",
] as const;

export interface CourseIncludePreset {
  kind: CourseIncludeKind;
  text: string;
  detail: string | null;
  icon: CourseIncludeIcon;
  color: string;
}

/**
 * The standard ready-made lines, offered first (the user's list, 2026-10-16).
 * A course that has no stored lines (an old page) is shown these.
 */
export const DEFAULT_COURSE_INCLUDES: readonly CourseIncludePreset[] = [
  {
    kind: "access",
    text: "Access",
    detail: "Watch every lesson as often as you like",
    icon: "calendar-check",
    color: "#5da9ff",
  },
  {
    kind: "video",
    text: "On-demand video",
    detail: null,
    icon: "monitor-play",
    color: "#f472b6",
  },
  {
    kind: "custom",
    text: "Certificate of completion",
    detail: "Yours once you finish the course",
    icon: "certificate",
    color: "#fbbf24",
  },
  {
    kind: "custom",
    text: "Doubt support in Discussions",
    detail: "Ask under any lesson and get answers",
    icon: "chats-circle",
    color: "#4ade80",
  },
  {
    kind: "custom",
    text: "Smooth player on any device",
    detail: "Phone, tablet or laptop, no distractions",
    icon: "devices",
    color: "#a16cff",
  },
];

/** Lines the editor can pick with one click, beyond the defaults. */
export const SUGGESTED_COURSE_INCLUDES: readonly Omit<
  CourseIncludePreset,
  "color"
>[] = [
  {
    kind: "custom",
    text: "In-depth lectures",
    detail: "Every topic explained step by step",
    icon: "book-open",
  },
  {
    kind: "custom",
    text: "Notes for every lesson",
    detail: "Read and revise at your own pace",
    icon: "file-text",
  },
  {
    kind: "custom",
    text: "Hands-on coding practice",
    detail: "Write and run code as you learn",
    icon: "terminal-window",
  },
  {
    kind: "custom",
    text: "Downloadable lectures",
    detail: "Save lessons and watch them offline",
    icon: "download-simple",
  },
  {
    kind: "custom",
    text: "Downloadable resources",
    detail: "Slides, notes and files for every lesson",
    icon: "folder-open",
  },
  {
    kind: "custom",
    text: "Source code",
    detail: "Every project's code, ready to run",
    icon: "code",
  },
  {
    kind: "custom",
    text: "Real-world projects",
    detail: "Build what you learn as you go",
    icon: "rocket",
  },
  {
    kind: "custom",
    text: "Quizzes and assignments",
    detail: "Check your understanding as you go",
    icon: "puzzle-piece",
  },
  {
    kind: "custom",
    text: "Lifetime updates",
    detail: "New lessons as the course grows",
    icon: "infinity",
  },
  {
    kind: "custom",
    text: "Community access",
    detail: "Learn alongside other students",
    icon: "users-three",
  },
  {
    kind: "custom",
    text: "Interview preparation",
    detail: "The questions that come up, answered",
    icon: "briefcase",
  },
  {
    kind: "custom",
    text: "Priority support",
    detail: "Your questions answered first",
    icon: "headset",
  },
];

/** How many options of their own a creator can keep. */
export const MAX_COURSE_INCLUDE_OPTIONS = 30;

/** How many lines a course's card can have. */
export const MAX_COURSE_INCLUDES = 10;

/** The most characters in a line's title and in its detail. */
export const COURSE_INCLUDE_TEXT_MAX = 60;
export const COURSE_INCLUDE_DETAIL_MAX = 90;

/**
 * True when `text` is the title of a ready-made option (any kind, any
 * case), or the name the picker shows for one ("Access period"). A
 * creator's own option may not take one of these titles.
 */
export function isReadyMadeIncludeTitle(text: string): boolean {
  const title = text.trim().toLowerCase();
  return (
    title === "access period" ||
    [...DEFAULT_COURSE_INCLUDES, ...SUGGESTED_COURSE_INCLUDES].some(
      (preset) => preset.text.toLowerCase() === title,
    )
  );
}
