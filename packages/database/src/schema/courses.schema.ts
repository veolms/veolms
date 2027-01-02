import type { Generated } from "kysely";

export type CourseStatus = "draft" | "published" | "archived";
export type CourseDifficulty = "beginner" | "intermediate" | "advanced";
export type LessonContentType =
  "video" | "audio" | "image" | "document" | "quiz";
/** The kinds of content a lesson can hold one of each of. */
export type LessonContentKind = Exclude<LessonContentType, "quiz">;
export type AccessType = "everyone" | "restricted";
export type AccessDurationType =
  "lifetime" | "fixed_duration" | "custom_expiration";
export type PricingType = "free" | "paid";
export type CourseDeletionJobStatus = "scheduled" | "processing" | "failed";
export type CourseDeletionStorageItemStatus =
  "scheduled" | "processing" | "failed";
export type CourseDeletionStorageDeleteMode = "object" | "prefix" | "veo-media";

export interface CourseTable {
  id: string;
  slug: string;
  title: string;
  short_description: string | null;
  description: string | null;
  status: CourseStatus;
  creator_id: string | null;
  category_id: string | null;
  difficulty: CourseDifficulty | null;
  thumbnail_media_id: string | null;
  thumbnail_url: string | null;
  trailer_media_id: string | null;
  banner_media_id: string | null;
  /** The square picture the phone's media controls show while a lesson plays. */
  cover_art_media_id: string | null;
  instructor_alias: string | null;
  version: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  published_at: Date | null;
  deleted_at: Date | null;
  /**
   * Kept off every list and bought from its own link; it unlocks the
   * courses (or the parts of courses) it links. See "Partial access".
   */
  unlisted: Generated<boolean>;
  /**
   * The course's place in the order an admin set (0 first). Null: not
   * placed, listed after the placed courses in each list's own order.
   */
  sort_position: number | null;
  /**
   * Veo Media marks every viewer's copy of the course's videos. Set while
   * the course has no video; fixed from its first one.
   */
  forensic_watermark: Generated<boolean>;
}

export interface CategoryTable {
  id: string;
  name: string;
  slug: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

export interface CourseSectionTable {
  id: string;
  course_id: string;
  title: string;
  position: number;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

export interface CourseLessonTable {
  id: string;
  course_id: string;
  section_id: string;
  title: string;
  description: string | null;
  content_type: LessonContentType;
  content_media_id: string | null;
  /** The picture staff chose; null shows the video's automatic frame. */
  thumbnail_media_id: Generated<string | null>;
  position: number;
  is_preview: Generated<boolean>;
  is_published: Generated<boolean>;
  /** Saves of the lesson's details so far; see the lesson-details-version migration. */
  details_version: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

/**
 * The content one kind of a lesson holds (see the lesson-contents
 * migration). The lesson's `content_type` names the kind learners are
 * shown, and its `content_media_id` is that row's media.
 */
export interface CourseLessonContentTable {
  lesson_id: string;
  content_type: LessonContentKind;
  media_id: string | null;
  /** A document's text, in Markdown; null for every other kind. */
  body: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LessonResourceTable {
  id: string;
  lesson_id: string;
  media_asset_id: string;
  title: string;
  description: string | null;
  position: number;
  created_at: Generated<Date>;
  deleted_at: Date | null;
}

export interface CourseAccessRuleTable {
  id: string;
  course_id: string;
  access_type: AccessType;
  duration_type: AccessDurationType;
  duration_days: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CoursePricingTable {
  id: string;
  course_id: string;
  pricing_type: PricingType;
  price: number;
  currency: Generated<string>;
  /** What a learner pays; never above `price` (see 20261020120000). */
  sale_price: number;
  /** Show the discount as a badge on the course's cards. */
  show_discount_badge: Generated<boolean>;
  /**
   * Had only through another course's link: free, restricted, and left out
   * of the catalogue (see 20261029120000).
   */
  linked_only: Generated<boolean>;
  /** How many interest-free EMIs the course is sold in; 0 for none. */
  emi_parts: Generated<number>;
  /**
   * The price for buyers outside India, in this currency's minor units
   * (cents): set together or not at all (see 20261101120000). A course
   * without it is sold in rupees everywhere.
   */
  international_currency: string | null;
  international_price_minor: number | null;
  international_sale_price_minor: number | null;
  /**
   * The international price is the automatic one (the rupee prices at the
   * day's rate, rounded up to .99), worked out again when they change.
   */
  international_price_auto: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CourseSettingsTable {
  id: string;
  course_id: string;
  allow_qa: Generated<boolean>;
  allow_comments: Generated<boolean>;
  allow_downloads: Generated<boolean>;
  allow_notes: Generated<boolean>;
  certificate_enabled: Generated<boolean>;
  /** Learners are told about the course's quizzes (off by default). */
  quiz_notifications_enabled: Generated<boolean>;
  /** The course's quizzes are shown to learners (each quiz also has its own status). */
  quizzes_published: Generated<boolean>;
  show_instructor_name: Generated<boolean>;
  language: Generated<string>;
  estimated_duration: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * A creator's own "This course includes" option, offered on every course they
 * edit (see 20261211120000). Picking it copies it into `course_includes`.
 */
export interface CourseIncludeOptionTable {
  id: string;
  owner_id: string;
  text: string;
  detail: string | null;
  icon: string | null;
  color: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CourseIncludeTable {
  id: string;
  course_id: string;
  text: string;
  /** A quieter line under `text` (see 20261029130000). */
  detail: string | null;
  icon: string | null;
  /** The icon's colour, `#rrggbb`; its square is a tint of the same. */
  color: string | null;
  /** 'video': the words are written from the curriculum when shown. */
  kind: Generated<"custom" | "video" | "access">;
  position: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  /** Set when the line is deleted; Restore clears it. Null: shown. */
  deleted_at: Date | null;
}

/** Whoever holds `course_id` also holds `linked_course_id`. */
export interface CourseLinkTable {
  id: Generated<string>;
  course_id: string;
  linked_course_id: string;
  position: Generated<number>;
  /** The linked course's sections the link opens; null for all of them. */
  section_ids: string[] | null;
  created_at: Generated<Date>;
}

export interface CourseDeletionJobTable {
  id: string;
  course_id: string;
  scheduled_for: Date;
  status: CourseDeletionJobStatus;
  attempt_count: Generated<number>;
  next_attempt_at: Date | null;
  lease_until: Date | null;
  last_error: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CourseDeletionStorageItemTable {
  id: string;
  course_id: string;
  deletion_job_id: string;
  storage_key: string;
  delete_mode: CourseDeletionStorageDeleteMode;
  status: CourseDeletionStorageItemStatus;
  attempt_count: Generated<number>;
  next_attempt_at: Date | null;
  lease_until: Date | null;
  last_error: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
