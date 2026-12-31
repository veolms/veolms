import { z } from "zod";
import {
  QUIZ_TEXT_RESPONSE_RAW_MAX,
  quizAnswerLimitsSchema,
} from "./quiz-answer-text.ts";

export const quizStatusSchema = z.enum(["draft", "published", "archived"]);
export const quizQuestionTypeSchema = z.enum([
  "single_choice",
  "multiple_choice",
  "true_false",
  "short_answer",
]);
export const quizAttemptStatusSchema = z.enum([
  "in_progress",
  "submitted",
  "graded",
  "expired",
]);
export const quizFeedbackModeSchema = z.enum([
  "after_submit",
  "after_attempt",
  "never",
]);
const uuid = z.uuid();
const nonNegativeNumber = z.number().finite().nonnegative();
/**
 * How important a question is in interviews and real engineering work: 1 to
 * 5 stars, or null when it is not rated (no stars are shown). Optional, so
 * an omitted rating leaves a stored one unchanged on an update. Declared
 * before every schema that uses it.
 */
export const quizImportanceSchema = z
  .number()
  .int()
  .min(1)
  .max(5)
  .nullable()
  .optional();
/**
 * How much the course builds on a question, a three-step hierarchy: "core"
 * (later topics build on it), "important" (needed, but less builds on it),
 * "optional" (more practice of an idea already tested). A question has one
 * category or none (null).
 */
export const quizQuestionCategorySchema = z.enum([
  "core",
  "important",
  "optional",
]);
export type QuizQuestionCategory = z.infer<typeof quizQuestionCategorySchema>;
/** The label learners and authors see for each category. */
export const QUIZ_QUESTION_CATEGORY_LABELS: Record<
  QuizQuestionCategory,
  string
> = {
  core: "Must know",
  important: "Important",
  optional: "Extra practice",
};
/** Optional, so an omitted category leaves a stored one unchanged. */
const questionCategoryField = quizQuestionCategorySchema.nullable().optional();

export const quizResponseValueSchema = z.strictObject({
  selectedOptionIds: z.array(uuid).max(100).default([]),
  textResponse: z.string().max(QUIZ_TEXT_RESPONSE_RAW_MAX).optional(),
});
export const quizAnswerInputSchema = z.strictObject({
  questionId: uuid,
  responseValue: quizResponseValueSchema,
  timeSpentSeconds: z.number().int().min(0).max(86_400).optional(),
});
export const bulkQuizAnswersRequestSchema = z.strictObject({
  answers: z.array(quizAnswerInputSchema).max(500),
});

/**
 * What a learner sees of a question while attempting it. Questions and
 * options arrive in the order to show them (shuffled when the assignment
 * says so); the authored position is deliberately not sent.
 */
export const quizOptionSchema = z.strictObject({
  id: uuid,
  text: z.string().min(1),
});
export const learnerQuizQuestionSchema = z.strictObject({
  id: uuid,
  questionType: quizQuestionTypeSchema,
  prompt: z.string().min(1),
  points: nonNegativeNumber,
  options: z.array(quizOptionSchema),
  importance: quizImportanceSchema,
  category: questionCategoryField,
  /**
   * A written answer's shortest and longest length, in characters. Null for
   * a choice question and for a written answer saved before limits existed
   * (it allows any answer that is not blank, up to 2000 characters).
   */
  answerLimits: quizAnswerLimitsSchema.nullable().optional(),
});
export const quizPricingTypeSchema = z.enum(["free", "paid"]);

/**
 * Delivery rules of a quiz attached to a lesson. Pricing is not part of it:
 * the quiz price belongs to the course (`quizCoursePricingSchema`).
 */
export const quizAssignmentSchema = z.strictObject({
  id: uuid,
  quizId: uuid,
  quizVersionId: uuid,
  courseId: uuid,
  lessonId: uuid,
  required: z.boolean(),
  passPercentage: z.number().min(0).max(100),
  maxAttempts: z.number().int().positive(),
  timeLimitSeconds: z.number().int().positive().nullable(),
  shuffleQuestions: z.boolean(),
  shuffleOptions: z.boolean(),
  feedbackMode: quizFeedbackModeSchema,
  availableFrom: z.string().nullable(),
  availableUntil: z.string().nullable(),
});
export const instructorQuizAssignmentSchema = quizAssignmentSchema.extend({
  quizTitle: z.string().min(1),
});
export const courseQuizAssignmentsResponseSchema = z.array(
  instructorQuizAssignmentSchema,
);

/** One row of the author's quiz library. */
export const quizSummarySchema = z.strictObject({
  id: uuid,
  title: z.string().min(1).max(255),
  status: quizStatusSchema,
  updatedAt: z.string(),
  /** Questions in the newest version. */
  questionCount: z.number().int().nonnegative(),
  publishedVersionCount: z.number().int().nonnegative(),
  /** A lesson's published notes link it (a quiz made for a note). */
  inNote: z.boolean(),
});
export const quizAuthoringQuestionSchema = z.strictObject({
  id: uuid,
  questionType: quizQuestionTypeSchema,
  prompt: z.string().min(1),
  points: nonNegativeNumber,
  explanation: z.string().nullable(),
  options: z.array(
    z.strictObject({
      id: uuid,
      text: z.string().min(1),
      isCorrect: z.boolean(),
      /** A one-line reason shown on a graded result; null when none. */
      feedback: z.string().nullable(),
    }),
  ),
  importance: quizImportanceSchema,
  category: questionCategoryField,
  /** A short answer's length limits; null for legacy and choice questions. */
  answerLimits: quizAnswerLimitsSchema.nullable().optional(),
});
/** A quiz as its author edits it. */
export const quizSchema = z.strictObject({
  id: uuid,
  title: z.string().min(1).max(255),
  description: z.string().nullable(),
  /** Draft (hidden from learners) or published; archived is not offered. */
  status: quizStatusSchema.optional(),
  versions: z.array(
    z.strictObject({
      id: uuid,
      versionNumber: z.number().int().positive(),
      publishedAt: z.string().nullable(),
      /** Questions learners get from a published version; null for a draft. */
      questionCount: z.number().int().min(0).nullable(),
    }),
  ),
  /**
   * The version edits apply to: the draft when there is one, otherwise the
   * newest version. It is the only version sent with its questions.
   */
  editableVersion: z
    .strictObject({
      id: uuid,
      instructions: z.string().nullable(),
      publishedAt: z.string().nullable(),
      questions: z.array(quizAuthoringQuestionSchema),
    })
    .nullable(),
  assignments: z.array(quizAssignmentSchema),
  /**
   * How many different learners have taken this quiz on a lesson it is still
   * on, leaving out the person asking and the course creator. Staff see it in
   * the warning before deleting or taking the quiz off a lesson.
   */
  learnerAttemptCount: z.number().int().min(0),
});
export const createQuizRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(255),
  description: z.string().max(2_000).nullable().optional(),
  instructions: z.string().max(5_000).nullable().optional(),
});
/** Draft (hidden from learners) or published (shown), for one quiz. */
export const quizVisibilitySchema = z.enum(["draft", "published"]);
export type QuizVisibility = z.infer<typeof quizVisibilitySchema>;
export const setQuizStatusRequestSchema = z.strictObject({
  status: quizVisibilitySchema,
});
/**
 * Publishing freezes the quiz's questions as a version (what can be
 * attached to a lecture). By default the quiz is then shown to learners;
 * "draft" freezes it but keeps it hidden ("Attach as draft").
 */
export const publishQuizRequestSchema = z
  .strictObject({ visibility: quizVisibilitySchema.optional() })
  .optional();
export const updateQuizRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(255).optional(),
  description: z.string().max(2_000).nullable().optional(),
  instructions: z.string().max(5_000).nullable().optional(),
});
export const quizOptionInputSchema = z.strictObject({
  id: uuid.optional(),
  text: z.string().trim().min(1).max(1_000),
  isCorrect: z.boolean(),
  feedback: z.string().trim().max(300).nullable().optional(),
  weight: z.number().finite().min(0).max(1).optional(),
  position: z.number().int().nonnegative().optional(),
});
export const createQuizQuestionRequestSchema = z.strictObject({
  questionType: quizQuestionTypeSchema,
  prompt: z.string().trim().min(1).max(5_000),
  points: z.number().finite().positive().max(10_000),
  position: z.number().int().nonnegative().optional(),
  explanation: z.string().max(5_000).nullable().optional(),
  // Empty for a short answer, which is a free response with no key. The
  // choice types are held to "at least one correct option" by the API.
  options: z.array(quizOptionInputSchema).max(100),
  importance: quizImportanceSchema,
  category: questionCategoryField,
  /**
   * Only for a short answer (the API refuses limits on a choice question).
   * Omitted: a new short answer gets the default limits, an edited one keeps
   * its own. Null removes them, so the question takes the legacy limits.
   */
  answerLimits: quizAnswerLimitsSchema.nullable().optional(),
});
export const createQuizWithQuestionsRequestSchema =
  createQuizRequestSchema.extend({
    questions: z.array(createQuizQuestionRequestSchema).max(100),
  });
export const updateQuizQuestionRequestSchema = createQuizQuestionRequestSchema
  .partial()
  .extend({
    options: z.array(quizOptionInputSchema).max(100).optional(),
  });
export const assignQuizRequestSchema = z.strictObject({
  quizVersionId: uuid,
  required: z.boolean().optional(),
  passPercentage: z.number().min(0).max(100).optional(),
  maxAttempts: z.number().int().positive().max(100).optional(),
  timeLimitSeconds: z
    .number()
    .int()
    .positive()
    .max(86_400)
    .nullable()
    .optional(),
  shuffleQuestions: z.boolean().optional(),
  shuffleOptions: z.boolean().optional(),
  feedbackMode: quizFeedbackModeSchema.optional(),
  availableFrom: z.coerce.date().nullable().optional(),
  availableUntil: z.coerce.date().nullable().optional(),
});
export const updateQuizAssignmentRequestSchema = assignQuizRequestSchema
  .omit({ quizVersionId: true })
  .extend({ quizVersionId: uuid.optional() });

/** Highest quiz pass price, in whole major currency units. Keeps order totals well inside DB and gateway limits. */
export const MAX_QUIZ_PRICE = 1_000_000;

export const setQuizCoursePricingRequestSchema = z
  .strictObject({
    pricingType: quizPricingTypeSchema,
    price: z.number().int().nonnegative().max(MAX_QUIZ_PRICE).default(0),
    /** Optional: the server always uses the course's currency and rejects a different one. */
    currency: z.string().length(3).optional(),
    salePrice: z
      .number()
      .int()
      .positive()
      .max(MAX_QUIZ_PRICE)
      .nullable()
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.pricingType !== "paid") return;
    if (value.price <= 0) {
      ctx.addIssue({
        code: "custom",
        path: ["price"],
        message: "A paid quiz pass needs a price greater than 0.",
      });
    }
    if (
      value.salePrice !== null &&
      value.salePrice !== undefined &&
      value.salePrice >= value.price
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["salePrice"],
        message: "Sale price must be lower than the price.",
      });
    }
  });

/**
 * The course's quiz pass price, in the course's own currency. A course with
 * no price set reads as free.
 */
export const quizCoursePricingSchema = z.strictObject({
  pricingType: quizPricingTypeSchema,
  price: z.number().int().nonnegative(),
  salePrice: z.number().int().positive().nullable(),
});

export const quizPricingPreviewResponseSchema = z.strictObject({
  /** Null while the course has no quiz pricing row, i.e. its quizzes are free. */
  quizPricingId: uuid.nullable(),
  pricingType: quizPricingTypeSchema,
  catalogPrice: z.number().int().nonnegative(),
  salePrice: z.number().int().nonnegative().nullable(),
  currency: z.string().length(3),
  /** True when the caller may attempt without buying. */
  isEnrolled: z.boolean(),
});
/** One saved answer, as the learner's page holds it. */
export const lastTryAnswerSchema = z.object({
  selectedOptionIds: z.array(uuid).default([]),
  textResponse: z.string().max(QUIZ_TEXT_RESPONSE_RAW_MAX).optional(),
});
/**
 * The learner's most recent closed try, so a new try can show it beside
 * the new answers. `wrongQuestionIds` is null when the quiz shows no
 * feedback: nothing is marked then.
 */
export const learnerQuizLastTrySchema = z.strictObject({
  attemptNumber: z.number().int().positive(),
  answers: z.record(z.string(), lastTryAnswerSchema),
  wrongQuestionIds: z.array(uuid).nullable(),
});
export const learnerQuizAttemptSchema = z.strictObject({
  id: uuid,
  attemptNumber: z.number().int().positive(),
  status: quizAttemptStatusSchema,
  /** Time limit or due date, whichever ends the attempt first. */
  expiresAt: z.string().nullable(),
  /** Server clock when this was sent; count down against it, not the device. */
  serverNow: z.string(),
  questions: z.array(learnerQuizQuestionSchema),
  /**
   * AI scores the written answers when this attempt is submitted. A short
   * answer is then not held back by the minimum: the AI gives it partial
   * credit. The minimum stays as a guide to how much to write.
   */
  writtenScoredByAi: z.boolean().optional(),
  answers: z.record(z.string(), lastTryAnswerSchema),
  /** The score that passes, as a percentage. */
  passPercentage: z.number().min(0).max(100),
  /** Null on a first try, and on a try opened before last tries were kept. */
  lastTry: learnerQuizLastTrySchema.nullable(),
});
/**
 * A quiz to take without internet. `attempt` is the learner's open try, or
 * the one they would start now: it is not stored and uses up no try until it
 * is handed in under its id. Null for a quiz with a time limit, which only
 * the server can keep.
 */
export const quizCopySchema = z.strictObject({
  assignmentId: uuid,
  quizVersionId: uuid,
  timeLimitSeconds: z.number().int().positive().nullable(),
  attempt: learnerQuizAttemptSchema.nullable(),
});
export type QuizCopy = z.infer<typeof quizCopySchema>;
/** A copy's answers, handed in: the same `attemptId` again is the same try. */
export const handInQuizCopyRequestSchema = z.strictObject({
  attemptId: uuid,
  quizVersionId: uuid,
  answers: bulkQuizAnswersRequestSchema.shape.answers,
  allowIncomplete: z.boolean().optional(),
});
export type HandInQuizCopyRequest = z.infer<typeof handInQuizCopyRequestSchema>;
/** Why a question counted as incomplete when the quiz was submitted. */
export const quizIncompleteReasonSchema = z.enum(["not_answered", "too_short"]);
export type QuizIncompleteReason = z.infer<typeof quizIncompleteReasonSchema>;
/**
 * A learner's submit. With `allowIncomplete` ("Submit anyway") blank and
 * too-short answers no longer stop it: they score 0. The body is optional.
 */
export const submitQuizAttemptRequestSchema = z
  .strictObject({ allowIncomplete: z.boolean().optional() })
  .optional();
export type SubmitQuizAttemptRequest = z.infer<
  typeof submitQuizAttemptRequestSchema
>;
/** The five steps a written answer is scored in, as a percentage. */
export const QUIZ_WRITTEN_LEVELS = [0, 25, 50, 75, 100] as const;
export const quizWrittenLabelSchema = z.enum([
  "correct",
  "mostly_correct",
  "partly_correct",
  "incorrect",
]);
export type QuizWrittenLabel = z.infer<typeof quizWrittenLabelSchema>;
/**
 * How a written answer was scored. `ai`: by the AI (Platform → AI, Written
 * answers). `rule`: without AI, any answer within the limits earned the
 * points. `feedback` is the AI's reason, when there is one and the quiz
 * shows it.
 */
export const quizWrittenGradeSchema = z.strictObject({
  score: z.number().int().min(0).max(100),
  label: quizWrittenLabelSchema,
  feedback: z.string().nullable(),
  source: z.enum(["ai", "rule"]),
});
export type QuizWrittenGrade = z.infer<typeof quizWrittenGradeSchema>;
/** The try before this one, for "+N this try". */
export const quizPreviousAttemptSchema = z.strictObject({
  attemptNumber: z.number().int().positive(),
  scoreObtained: nonNegativeNumber,
  maxScore: nonNegativeNumber,
  scorePercentage: nonNegativeNumber,
  /** Both tries used the same quiz version: marks compare, otherwise percent. */
  sameQuizVersion: z.boolean(),
});
export const quizResultSchema = z.strictObject({
  attemptId: uuid,
  attemptNumber: z.number().int().positive(),
  score: nonNegativeNumber,
  maxScore: nonNegativeNumber,
  /**
   * Not capped at 100: attempts imported from another platform keep the
   * score it recorded, which can be above the quiz's current total.
   */
  percentage: nonNegativeNumber,
  /** The score that passes, as a percentage. */
  passPercentage: z.number().min(0).max(100),
  /** Null on a first try, and when the last try is not comparable. */
  previousAttempt: quizPreviousAttemptSchema.nullable(),
  passed: z.boolean(),
  status: quizAttemptStatusSchema,
  /**
   * The AI is still scoring the written answers: the score and pass are
   * not known yet. Ask for the result again in a few seconds.
   */
  beingChecked: z.boolean().optional(),
  feedbackMode: quizFeedbackModeSchema,
  answers: z
    .array(
      z.strictObject({
        questionId: uuid,
        prompt: z.string().min(1),
        selectedOptionTexts: z.array(z.string()),
        correctOptionTexts: z.array(z.string()),
        textResponse: z.string().nullable().optional(),
        isCorrect: z.boolean(),
        pointsAwarded: nonNegativeNumber,
        /** What the question is worth, for "4 / 5 pts". */
        pointsPossible: nonNegativeNumber.optional(),
        explanation: z.string().nullable(),
        /**
         * The one-line reasons on the options the learner picked. Filled
         * only where the explanation is revealed, otherwise empty.
         */
        pickedOptionFeedback: z
          .array(z.strictObject({ optionId: uuid, text: z.string() }))
          .default([]),
        importance: quizImportanceSchema,
        category: questionCategoryField,
        /**
         * Why the question scored 0 without being wrong: nothing answered,
         * or a written answer under its minimum. Null otherwise.
         */
        incompleteReason: quizIncompleteReasonSchema.nullable().optional(),
        /** A written answer's score; null while it is being checked. */
        writtenGrade: quizWrittenGradeSchema.nullable().optional(),
      }),
    )
    .optional(),
});
export const quizHistoryEntrySchema = z.strictObject({
  id: uuid,
  attemptNumber: z.number().int().positive(),
  status: quizAttemptStatusSchema,
  score: nonNegativeNumber,
  passed: z.boolean(),
  submittedAt: z.string().nullable(),
});
export const quizHistoryResponseSchema = z.array(quizHistoryEntrySchema);
export const quizHistoryQuerySchema = z.strictObject({
  /** Only this quiz's attempts; every quiz's when left out. */
  assignmentId: uuid.optional(),
});
export const quizAnswerSyncResponseSchema = z.strictObject({
  saved: z.literal(true),
});
export const quizDeleteResponseSchema = z.strictObject({
  success: z.literal(true),
});
/** A quiz the learner can take, with where they stand on it. */
export const myQuizAssignmentSchema = z.strictObject({
  id: uuid,
  courseId: uuid,
  lessonId: uuid,
  quizTitle: z.string(),
  lessonTitle: z.string(),
  courseTitle: z.string(),
  maxAttempts: z.number().int().positive(),
  passPercentage: z.number().min(0).max(100),
  availableFrom: z.string().nullable(),
  availableUntil: z.string().nullable(),
  activeAttemptId: uuid.nullable(),
  attemptCount: z.number().int().nonnegative(),
  latestAttemptStatus: quizAttemptStatusSchema.nullable(),
  bestScore: z.number().nonnegative().nullable(),
  latestPassed: z.boolean().nullable(),
});
export const myQuizAssignmentsResponseSchema = z.strictObject({
  assignments: z.array(myQuizAssignmentSchema),
});
/**
 * One assignment's outcomes. `students` lists those who attempted first, the
 * latest activity first, then those who have not attempted, by name.
 */
/** Quizzes a page of the staff list brings. */
export const STAFF_QUIZZES_PAGE_SIZE = 30;
export const staffQuizSortSchema = z.enum(["recent", "pass", "tried", "name"]);

const commaList = <Item extends z.ZodType<string, string>>(
  item: Item,
  max: number,
) =>
  z
    .string()
    .max(4000)
    .transform((value) => value.split(",").filter(Boolean))
    .pipe(z.array(item).min(1).max(max));

/**
 * The staff Quizzes list: search, filters and order run on the server, so
 * they are true for the whole list and not only for the rows loaded.
 */
export const staffQuizListQuerySchema = z.strictObject({
  /** Matched against the quiz, course and lesson titles. */
  search: z.string().trim().max(200).optional(),
  courseIds: commaList(uuid, 100).optional(),
  /** Quizzes on any of the courses, or on none of them (exclude). */
  courseMode: z.enum(["include", "exclude"]).optional(),
  statuses: commaList(quizStatusSchema, 3).optional(),
  statusMode: z.enum(["include", "exclude"]).optional(),
  /**
   * Newest, lowest pass rate (quizzes without results last), most taken or
   * by title. "pass" needs the right to see results.
   */
  sort: staffQuizSortSchema.default("recent"),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(STAFF_QUIZZES_PAGE_SIZE),
  /** Only this quiz, whatever the filters say: the one open in the panel. */
  quizId: uuid.optional(),
});

/** Latest outcomes over the lessons whose results the caller may see. */
export const staffQuizResultsSchema = z.strictObject({
  attempted: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  /** Over every graded attempt; null when there is none. */
  averageScore: z.number().nonnegative().nullable(),
});

export const staffQuizRowSchema = z.strictObject({
  ...quizSummarySchema.shape,
  lessons: z.array(
    z.strictObject({
      assignmentId: uuid,
      courseId: uuid,
      lessonId: uuid,
      lessonTitle: z.string(),
      required: z.boolean(),
      passPercentage: z.number().min(0).max(100),
      maxAttempts: z.number().int().positive(),
      timeLimitSeconds: z.number().int().positive().nullable(),
      /** The course and the lesson are published: learners can take it. */
      live: z.boolean().default(false),
      /** Whether the caller may read this lesson's results. */
      resultsVisible: z.boolean().default(true),
    }),
  ),
  /** Null when the caller may not see this quiz's results. */
  results: staffQuizResultsSchema.nullable(),
});

export const staffQuizListSchema = z.strictObject({
  quizzes: z.array(staffQuizRowSchema),
  /** How many match, loaded or not. */
  total: z.number().int().nonnegative(),
  /** The `offset` of the next page; null on the last. */
  nextOffset: z.number().int().positive().nullable(),
  /** Every course the caller's quizzes are on, with how many each has. */
  courses: z.array(
    z.strictObject({
      id: uuid,
      title: z.string(),
      thumbnailUrl: z.string().nullable(),
      quizzes: z.number().int().nonnegative(),
    }),
  ),
  statusCounts: z.strictObject({
    draft: z.number().int().nonnegative(),
    published: z.number().int().nonnegative(),
    archived: z.number().int().nonnegative(),
  }),
  /** False: no numbers about learners are in the answer at all. */
  canSeeResults: z.boolean(),
  /** The numbers on top. They follow the course filter and nothing else. */
  summary: z.strictObject({
    totalQuizzes: z.number().int().nonnegative(),
    /** Learners of the chosen courses; null without a course filter. */
    learners: z.number().int().nonnegative().nullable(),
    /** The mean of the courses' averages; null when nothing is graded. */
    averageScore: z.number().nonnegative().nullable(),
    passRate: z.number().nonnegative().nullable(),
  }),
});

/** A student's standing on a quiz, by their latest attempt. */
export const quizStudentResultSchema = z.enum([
  "passed",
  "failed",
  "in_progress",
  /** Handed in; a written answer has no score yet. */
  "being_checked",
  "not_attempted",
]);

export const quizAnalyticsSchema = z.strictObject({
  assignedStudents: z.number().int().nonnegative(),
  attempted: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  // The fields with a default or optional here may be missing for the few
  // minutes of a release in which the server is still the older one.
  beingChecked: z.number().int().nonnegative().default(0),
  /** Graded attempts, earlier ones too: what the scores below are over. */
  scoredAttempts: z.number().int().nonnegative().optional(),
  notAttempted: z.number().int().nonnegative(),
  averageScore: z.number().nonnegative(),
  highestScore: z.number().nonnegative(),
  lowestScore: z.number().nonnegative(),
  students: z.array(
    z.strictObject({
      studentId: uuid,
      studentName: z.string(),
      /**
       * Present only for someone who may read the course's students, to
       * find a student by email.
       */
      studentEmail: z.string().nullable(),
      avatarUrl: z.string().nullable().default(null),
      attemptCount: z.number().int().nonnegative(),
      latestScore: z.number().nullable(),
      /**
       * The latest closed attempt's marks out of the quiz total ("6 / 21").
       * Null when the student has not attempted or the attempt is open.
       */
      latestMarks: z
        .strictObject({ obtained: nonNegativeNumber, max: nonNegativeNumber })
        .nullable(),
      status: quizStudentResultSchema,
      lastAttempt: z.string().nullable(),
    }),
  ),
});

/** One of a student's attempts on an assignment, as a manager lists them. */
export const quizSubmissionAttemptSummarySchema = z.strictObject({
  id: uuid,
  attemptNumber: z.number().int().positive(),
  status: quizAttemptStatusSchema,
  /** Marks obtained; null while the attempt is still open. */
  score: nonNegativeNumber.nullable(),
  /** The total the attempt is marked out of. */
  maxScore: nonNegativeNumber,
  /**
   * Null while the attempt is still open. Not capped at 100: attempts
   * imported from another platform can carry a recorded score above the
   * quiz's current total.
   */
  percentage: nonNegativeNumber.nullable(),
  passed: z.boolean().nullable(),
  submittedAt: z.string().nullable(),
});

/**
 * A question of a submission with the student's answer and the answer key.
 * Grading fields are null while the attempt is still open, and when the
 * attempt's answers were not recorded.
 */
export const quizSubmissionQuestionSchema = z.strictObject({
  id: uuid,
  questionType: quizQuestionTypeSchema,
  prompt: z.string(),
  points: nonNegativeNumber,
  explanation: z.string().nullable(),
  answered: z.boolean(),
  textResponse: z.string().nullable(),
  isCorrect: z.boolean().nullable(),
  pointsAwarded: nonNegativeNumber.nullable(),
  options: z.array(
    z.strictObject({
      id: uuid,
      text: z.string(),
      isCorrect: z.boolean(),
      selected: z.boolean(),
    }),
  ),
  importance: quizImportanceSchema,
  /** A written answer's score; `unsure`: the AI stayed unsure. */
  writtenGrade: quizWrittenGradeSchema
    .extend({ unsure: z.boolean() })
    .nullable()
    .optional(),
});

/**
 * One student's attempt on a quiz assignment, read by someone who manages
 * the course: every question with what the student answered, whether it was
 * right, the marks, and the totals. `attempts` lists all of the student's
 * attempts on the assignment, newest first, to switch between them.
 */
export const quizSubmissionSchema = z.strictObject({
  assignmentId: uuid,
  quizTitle: z.string(),
  lessonTitle: z.string().nullable(),
  passPercentage: z.number().min(0).max(100),
  student: z.strictObject({ id: uuid, name: z.string() }),
  attempts: z.array(quizSubmissionAttemptSummarySchema).min(1),
  attempt: z.strictObject({
    id: uuid,
    attemptNumber: z.number().int().positive(),
    status: quizAttemptStatusSchema,
    /** The AI is still scoring the written answers: no score yet. */
    beingChecked: z.boolean().optional(),
    startedAt: z.string(),
    submittedAt: z.string().nullable(),
    score: nonNegativeNumber.nullable(),
    maxScore: nonNegativeNumber,
    percentage: nonNegativeNumber.nullable(),
    passed: z.boolean().nullable(),
    /**
     * False for a submitted attempt with no saved answers: one imported with
     * only its score and dates. Its questions then carry no answer or marks.
     */
    answersRecorded: z.boolean(),
    questionCount: z.number().int().nonnegative(),
    answeredCount: z.number().int().nonnegative(),
    /** Null while the attempt is still open or its answers were not recorded. */
    correctCount: z.number().int().nonnegative().nullable(),
    questions: z.array(quizSubmissionQuestionSchema),
  }),
});
export const quizSubmissionQuerySchema = z.strictObject({
  /** Which attempt to show; the newest when left out. */
  attemptId: uuid.optional(),
});

export const courseQuizAnalyticsSchema = z.strictObject({
  totalQuizzes: z.number().int().nonnegative(),
  requiredQuizzes: z.number().int().nonnegative(),
  students: z.number().int().nonnegative(),
  averageQuizScore: z.number().nonnegative(),
  quizCompletionRate: z.number().min(0).max(100),
  passRate: z.number().min(0).max(100),
  quizzes: z.array(
    z.strictObject({
      assignmentId: uuid,
      quizTitle: z.string(),
      averageScore: z.number().nonnegative(),
      completionRate: z.number().min(0).max(100),
      passRate: z.number().min(0).max(100),
    }),
  ),
});
export const studentQuizReportSchema = z.strictObject({
  completedQuizzes: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  averageScore: z.number().nonnegative(),
  bestScore: z.number().nonnegative(),
  quizzes: z.array(
    z.strictObject({
      assignmentId: uuid,
      quizId: uuid.optional(),
      courseId: uuid.optional(),
      quizTitle: z.string(),
      attempts: z.number().int().nonnegative(),
      bestScore: z.number().nullable(),
      latestScore: z.number().nullable(),
      status: quizStudentResultSchema,
    }),
  ),
});

export type QuizStatus = z.infer<typeof quizStatusSchema>;
export type QuizQuestionType = z.infer<typeof quizQuestionTypeSchema>;
export type QuizAttemptStatus = z.infer<typeof quizAttemptStatusSchema>;
export type QuizResponseValue = z.infer<typeof quizResponseValueSchema>;
export type BulkQuizAnswersRequest = z.infer<
  typeof bulkQuizAnswersRequestSchema
>;
export type CreateQuizRequest = z.infer<typeof createQuizRequestSchema>;
export type CreateQuizWithQuestionsRequest = z.infer<
  typeof createQuizWithQuestionsRequestSchema
>;
export type UpdateQuizRequest = z.infer<typeof updateQuizRequestSchema>;
export type CreateQuizQuestionRequest = z.infer<
  typeof createQuizQuestionRequestSchema
>;
export type UpdateQuizQuestionRequest = z.infer<
  typeof updateQuizQuestionRequestSchema
>;
export type AssignQuizRequest = z.infer<typeof assignQuizRequestSchema>;
export type SetQuizCoursePricingRequest = z.infer<
  typeof setQuizCoursePricingRequestSchema
>;
export type UpdateQuizAssignmentRequest = z.infer<
  typeof updateQuizAssignmentRequestSchema
>;
export type LearnerQuizAttempt = z.infer<typeof learnerQuizAttemptSchema>;
export type LearnerQuizLastTry = z.infer<typeof learnerQuizLastTrySchema>;
export type QuizPreviousAttempt = z.infer<typeof quizPreviousAttemptSchema>;
export type QuizResult = z.infer<typeof quizResultSchema>;
export type QuizAssignment = z.infer<typeof quizAssignmentSchema>;
export type MyQuizAssignment = z.infer<typeof myQuizAssignmentSchema>;
export type QuizSummary = z.infer<typeof quizSummarySchema>;
export type StaffQuizSort = z.infer<typeof staffQuizSortSchema>;
export type StaffQuizListQuery = z.infer<typeof staffQuizListQuerySchema>;
export type StaffQuizRow = z.infer<typeof staffQuizRowSchema>;
export type StaffQuizList = z.infer<typeof staffQuizListSchema>;
export type Quiz = z.infer<typeof quizSchema>;
export type QuizSubmission = z.infer<typeof quizSubmissionSchema>;
export type QuizSubmissionQuestion = z.infer<
  typeof quizSubmissionQuestionSchema
>;
