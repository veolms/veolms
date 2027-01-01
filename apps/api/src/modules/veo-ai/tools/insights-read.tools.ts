/** How the academy, its courses, quizzes and labs do, for an AI app. */
import {
  aiUsageSummarySchema,
  analyticsCoursesResponseSchema,
  analyticsOverviewResponseSchema,
  analyticsRevenueResponseSchema,
  codingAssignmentAnalyticsSchema,
  courseQuizAnalyticsSchema,
  dashboardRangeSchema,
  dashboardSummaryResponseSchema,
  dashboardYourCourseSchema,
  quizAnalyticsSchema,
  quizSubmissionAttemptSummarySchema,
  quizSubmissionQuestionSchema,
  studentQuizReportSchema,
  type AiSettingsResponse,
  type CodingAssignmentAnalytics,
  type QuizSubmission,
} from "@veolms/contracts";
import { z } from "zod";
import { learnerCodeSchema } from "./learner-codes.ts";
import { byId, days, queryOf, readsBehind } from "./read-job.ts";

const defineRead = readsBehind("insights_read");

const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const id = z.uuid();
const ofCourse = z.strictObject({ courseId: id });
const ofPlace = z.strictObject({ assignmentId: id });
const range = z.strictObject({
  /** Whole days, in UTC. */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  courseId: id.optional(),
});
const thisYear = { from: "2026-01-01", to: "2026-12-31" };
/** Money in these is in the smallest unit. */
const PAISE = "Amounts are in paise.";

const student = quizAnalyticsSchema.shape.students.element;
const labResults = codingAssignmentAnalyticsSchema.shape;

export const INSIGHTS_READS = [
  defineRead({
    action: "dashboard",
    does: `The numbers of the dashboard: sales, learners, watch time, progress. ${PAISE}`,
    example: { range: "30d" as const },
    input: z.strictObject({ range: dashboardRangeSchema.optional() }),
    output: dashboardSummaryResponseSchema
      .extend({
        yourCourses: z.array(
          dashboardYourCourseSchema
            .omit({ thumbnailUrl: true, thumbnailSrcSet: true })
            .strip(),
        ),
      })
      .strip(),
    permission: "analytics.overview.read",
    read: (api, input) => api.get(`/analytics/dashboard${queryOf(input)}`),
  }),
  // The instructor routes show the whole academy to whoever may see it all.
  defineRead({
    action: "overview",
    does: `Sales, orders, enrolments and how each course does, in a range of days. ${PAISE}`,
    example: thisYear,
    input: range,
    output: analyticsOverviewResponseSchema,
    permission: "analytics.overview.read",
    read: (api, input) =>
      api.get(`/analytics/instructor/overview${queryOf(days(input))}`),
  }),
  defineRead({
    action: "revenue",
    does: `Sales and refunds by product, source, payment way and coupon. ${PAISE}`,
    example: thisYear,
    input: range,
    output: analyticsRevenueResponseSchema,
    permission: "analytics.course.read",
    read: (api, input) =>
      api.get(`/analytics/instructor/revenue${queryOf(days(input))}`),
  }),
  defineRead({
    action: "courses",
    does: "Enrolments, completion, top courses, content and quiz tries.",
    example: thisYear,
    input: range,
    output: analyticsCoursesResponseSchema,
    permission: "analytics.course.read",
    read: (api, input) =>
      api.get(`/analytics/instructor/courses${queryOf(days(input))}`),
  }),
  defineRead({
    action: "course_quizzes",
    does: "How learners do in all quizzes of a course.",
    example: { courseId: EXAMPLE },
    input: ofCourse,
    output: courseQuizAnalyticsSchema,
    permission: "submission.read",
    read: (api, { courseId }) => api.get(`/courses/${courseId}/quiz-analytics`),
  }),
  defineRead({
    action: "quiz_results",
    does: "How each learner did in one quiz on a lesson.",
    example: { assignmentId: EXAMPLE },
    input: ofPlace,
    output: quizAnalyticsSchema
      .extend({
        students: z.array(
          student
            .omit({ studentName: true, studentEmail: true, avatarUrl: true })
            .strip(),
        ),
      })
      .strip(),
    permission: "submission.read",
    read: async (api, { assignmentId }) => {
      const results = (await api.get(
        `/quiz-assignments/${assignmentId}/analytics`,
      )) as z.infer<typeof quizAnalyticsSchema>;
      return {
        ...results,
        students: byId(results.students, (one) => one.studentId),
      };
    },
  }),
  defineRead({
    action: "quiz_answers",
    does: "A learner's newest try of a quiz: right or wrong for each question. Written answers are left out.",
    example: { assignmentId: EXAMPLE, learner: "L-K7QF2M" },
    input: ofPlace.extend({ learner: learnerCodeSchema }),
    output: z.object({
      learnerId: id,
      quizTitle: z.string(),
      attempts: z.array(quizSubmissionAttemptSummarySchema),
      questions: z.array(
        quizSubmissionQuestionSchema
          .pick({
            id: true,
            questionType: true,
            prompt: true,
            points: true,
            answered: true,
            isCorrect: true,
            pointsAwarded: true,
          })
          .extend({
            options: z.array(
              quizSubmissionQuestionSchema.shape.options.element,
            ),
          })
          .strip(),
      ),
    }),
    permission: "submission.read",
    read: async (api, { assignmentId, learner }, { services, actor }) => {
      const { id: learnerId } = await services.learner(actor.id, learner);
      const submission = (await api.get(
        `/quiz-assignments/${assignmentId}/students/${learnerId}/submission`,
      )) as QuizSubmission;
      return {
        ...submission,
        learnerId,
        questions: submission.attempt.questions,
      };
    },
  }),
  defineRead({
    action: "learner_quizzes",
    does: "All quizzes of one learner: tries, best and newest score.",
    example: { learner: "L-K7QF2M" },
    input: z.strictObject({ learner: learnerCodeSchema }),
    output: studentQuizReportSchema,
    permission: "submission.read",
    read: async (api, { learner }, { services, actor }) => {
      const { id: learnerId } = await services.learner(actor.id, learner);
      return await api.get(`/students/${learnerId}/quiz-report`);
    },
  }),
  defineRead({
    action: "lab_results",
    does: "How learners do in one coding lab, and which tests they fail most.",
    example: { assignmentId: EXAMPLE },
    input: ofPlace,
    output: codingAssignmentAnalyticsSchema
      .extend({
        tests: z.array(
          labResults.tests.element
            .omit({ name: true })
            .extend({ title: z.string() })
            .strip(),
        ),
        learners: z.array(
          labResults.learners.element
            .omit({ userId: true, name: true, email: true })
            .extend({ learnerId: id })
            .strip(),
        ),
      })
      .strip(),
    permission: "submission.read",
    read: async (api, { assignmentId }) => {
      const results = (await api.get(
        `/coding-assignments/${assignmentId}/analytics`,
      )) as CodingAssignmentAnalytics;
      return {
        ...results,
        tests: results.tests.map((test) => ({ ...test, title: test.name })),
        learners: byId(results.learners, (one) => one.userId).map(
          (learner) => ({
            ...learner,
            learnerId: learner.userId,
          }),
        ),
      };
    },
  }),
  defineRead({
    action: "ai_usage",
    does: "What the academy's own AI cost this month, by feature and model.",
    example: {},
    input: z.strictObject({}),
    output: aiUsageSummarySchema.omit({ byPerson: true }).strip(),
    permission: "platform.settings.read",
    platformWide: true,
    read: async (api) =>
      ((await api.get("/platform/ai-settings")) as AiSettingsResponse).usage,
  }),
];
