import { z } from "zod";
import { orderFilterModeSchema } from "./commerce/order-filters.ts";
import { enrollmentStatusSchema } from "./course/enrollment.ts";
import { phoneNumberSchema } from "./auth/user.ts";

/**
 * Summary representation of a student learner in list views.
 */
export const studentSummarySchema = z.strictObject({
  id: z.string().uuid(),
  username: z.string(),
  displayName: z.string(),
  email: z.string().email().nullable().optional(),
  avatarUrl: z.string().nullable().optional(),
  bio: z.string().nullable().optional(),
  joinedAt: z.string().or(z.date()),
  enrolledCoursesCount: z.number().int().nonnegative(),
  completedCoursesCount: z.number().int().nonnegative(),
  averageProgressPercent: z.number().min(0).max(100),
  lastActiveAt: z.string().or(z.date()).nullable().optional(),
  enrolledCoursesPreview: z
    .array(
      z.strictObject({
        id: z.string().uuid(),
        title: z.string(),
        slug: z.string(),
        progressPercent: z.number().min(0).max(100),
      }),
    )
    .optional(),
});
export type StudentSummary = z.infer<typeof studentSummarySchema>;

/**
 * Lean representation used by the paginated student list.
 * Keep list rows small because this payload is retained by the infinite query.
 */
export const studentListItemSchema = z.strictObject({
  id: z.string().uuid(),
  username: z.string(),
  displayName: z.string(),
  email: z.string().email().nullable().optional(),
  /** Admins only; null for instructors and learners without a number. */
  phoneNo: z.string().nullable().optional(),
  avatarUrl: z.string().nullable().optional(),
  joinedAt: z.string().or(z.date()),
  /** When their newest course was bought or given; null without a course. */
  enrolledAt: z.string().nullable(),
  enrolledCoursesCount: z.number().int().nonnegative(),
  completedCoursesCount: z.number().int().nonnegative(),
  averageProgressPercent: z.number().min(0).max(100),
});
export type StudentListItem = z.infer<typeof studentListItemSchema>;

/** The most courses the list can be filtered by at once. */
export const MAX_STUDENT_COURSES = 100;

/**
 * Query parameters for cursor-based paginated student lists.
 */
export const studentListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  search: z.string().trim().optional(),
  courseId: z.string().uuid().optional(),
  /** Several courses, separated by commas; used instead of `courseId`. */
  courseIds: z
    .string()
    .max(4000)
    .transform((value) => value.split(",").filter(Boolean))
    .pipe(z.array(z.uuid()).min(1).max(MAX_STUDENT_COURSES))
    .optional(),
  /** Holders of any of the courses, or of none of them (exclude). */
  courseMode: orderFilterModeSchema.optional(),
  /**
   * Paid: bought at least one course and not fully refunded. Free: everybody
   * else, also those who were given a course. Needs billing.read.
   */
  studentType: z.enum(["free", "paid"]).optional(),
  status: z
    // "deactivated": closed accounts only, for those who may restore them.
    .enum(["all", "active", "completed", "inactive", "deactivated"])
    .default("all")
    .optional(),
  /** "enrolled" lists only students who have a course, newest course first. */
  sortBy: z
    .enum(["recent", "enrolled", "name", "courses", "progress"])
    .default("recent")
    .optional(),
  /** The order turned round, from its last student to its first. */
  reverse: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});
export type StudentListQuery = z.infer<typeof studentListQuerySchema>;
/** The same as a page asks it: the words of the address, before reading. */
export type StudentListParams = z.input<typeof studentListQuerySchema>;

/**
 * Response envelope for cursor-based student lists.
 */
export const studentListResponseSchema = z.strictObject({
  students: z.array(studentListItemSchema),
  nextCursor: z.string().nullable(),
  /** How many match the search and filters. First page only (no cursor). */
  totalCount: z.number().int().nonnegative().optional(),
  /**
   * Over the whole academy (an instructor: their own courses' learners),
   * whatever is searched or filtered. Sent with the first page only.
   */
  totals: z
    .strictObject({
      learnersCount: z.number().int().nonnegative(),
      /** Sent only to those who may see payments (billing.read). */
      paidLearnersCount: z.number().int().nonnegative().optional(),
      /** Students enrolled in at least one course. */
      activeLearnersCount: z.number().int().nonnegative(),
      totalEnrollmentsCount: z.number().int().nonnegative(),
      /** The average of the students' `averageProgressPercent`. */
      averageProgressPercent: z.number().min(0).max(100),
    })
    .optional(),
});
export type StudentListResponse = z.infer<typeof studentListResponseSchema>;

/**
 * Path parameter schema for querying a student by username.
 */
export const studentUsernameParamsSchema = z.object({
  username: z.string().min(1).max(100),
});
export type StudentUsernameParams = z.infer<typeof studentUsernameParamsSchema>;

/**
 * Detailed representation of a course enrolled by a student.
 */
export const studentCourseDetailSchema = z.strictObject({
  courseId: z.string().uuid(),
  courseTitle: z.string(),
  courseSlug: z.string(),
  courseDescription: z.string().nullable().optional(),
  courseThumbnailUrl: z.string().nullable().optional(),
  difficulty: z.string().nullable().optional(),
  enrolledAt: z.string().or(z.date()),
  enrollmentSource: z.string(),
  /**
   * Whether the learner can open the course now. An enrollment whose access
   * period has run out reads "expired" even while its row still says active.
   */
  accessStatus: enrollmentStatusSchema,
  /** When access began, and until when it lasts (null: lifetime). */
  accessStartsAt: z.string(),
  accessExpiresAt: z.string().nullable(),
  /**
   * The order this enrollment came from, and whether that order can still be
   * refunded. Sent to admins only; null and false for everyone else and for
   * an enrollment no order paid for.
   */
  orderId: z.string().uuid().nullable(),
  refundable: z.boolean(),
  /** The order behind it has an invoice. Admins only, like `orderId`. */
  hasInvoice: z.boolean(),
  /** When that order was refunded in full; null otherwise. */
  refundedAt: z.string().nullable(),
  progressPercent: z.number().min(0).max(100),
  completedLessonsCount: z.number().int().nonnegative(),
  totalLessonsCount: z.number().int().nonnegative(),
  lastAccessedAt: z.string().or(z.date()).nullable().optional(),
});
export type StudentCourseDetail = z.infer<typeof studentCourseDetailSchema>;

/**
 * Full details response for a specific student (/students/:username).
 */
export const studentDetailResponseSchema = z.strictObject({
  student: z.strictObject({
    id: z.string().uuid(),
    username: z.string(),
    displayName: z.string(),
    email: z.string().email().nullable().optional(),
    phoneNo: z.string().nullable().optional(),
    avatarUrl: z.string().nullable().optional(),
    bio: z.string().nullable().optional(),
    joinedAt: z.string().or(z.date()),
    socials: z.strictObject({
      githubUrl: z.string().nullable().optional(),
      linkedinUrl: z.string().nullable().optional(),
      websiteUrl: z.string().nullable().optional(),
    }),
    /** Set while the account is deactivated. */
    deactivation: z
      .strictObject({
        /** Null for an account closed before this was kept. */
        at: z.string().nullable(),
        byName: z.string().nullable(),
        reason: z.string().nullable(),
      })
      .nullable()
      .optional(),
  }),
  metrics: z.strictObject({
    enrolledCoursesCount: z.number().int().nonnegative(),
    completedCoursesCount: z.number().int().nonnegative(),
    inProgressCoursesCount: z.number().int().nonnegative(),
    averageProgressPercent: z.number().min(0).max(100),
    totalLessonsCompleted: z.number().int().nonnegative(),
  }),
  courses: z.array(studentCourseDetailSchema),
});
export type StudentDetailResponse = z.infer<typeof studentDetailResponseSchema>;

/**
 * An admin's change to a learner's contact details (PATCH
 * /students/:username/contact). The email is required: it can be changed but
 * never removed. A null phone number removes it. A changed email or number is
 * saved unverified, so the learner confirms it by code.
 */
export const studentContactUpdateRequestSchema = z.strictObject({
  email: z.string().trim().toLowerCase().email("Write a full email address."),
  phoneNo: phoneNumberSchema.nullable(),
});
export type StudentContactUpdateRequest = z.infer<
  typeof studentContactUpdateRequestSchema
>;

export const studentContactUpdateResponseSchema = z.strictObject({
  email: z.string().email(),
  phoneNo: z.string().nullable(),
});
export type StudentContactUpdateResponse = z.infer<
  typeof studentContactUpdateResponseSchema
>;

/**
 * Staff add a student by hand (POST /students). The account is created at
 * once with the student role; the student later signs in with this email and
 * a code, with no registration step. The email and number are saved
 * unverified. Courses listed here are opened in the same step, lifetime
 * unless `validUntil` is given; only published courses can be opened.
 */
export const studentCreateRequestSchema = z.strictObject({
  displayName: z
    .string()
    .trim()
    .min(1, "Write the name of the student.")
    .max(100, "Name is too long"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(255)
    .email("Write a full email address."),
  phoneNo: phoneNumberSchema.nullable().optional(),
  courseIds: z.array(z.uuid()).max(50).optional(),
  validUntil: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type StudentCreateRequest = z.infer<typeof studentCreateRequestSchema>;

export const studentCreateResponseSchema = z.strictObject({
  id: z.uuid(),
  username: z.string(),
  displayName: z.string(),
  email: z.string().email(),
  phoneNo: z.string().nullable(),
  grantedCourseIds: z.array(z.uuid()),
  /** False when the welcome email could not be sent; the account stands. */
  welcomeEmailSent: z.boolean(),
});
export type StudentCreateResponse = z.infer<typeof studentCreateResponseSchema>;
