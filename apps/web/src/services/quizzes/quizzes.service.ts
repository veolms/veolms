import { api } from "../../lib/api-client";
import {
  bulkQuizAnswersRequestSchema,
  courseQuizAnalyticsSchema,
  courseQuizAssignmentsResponseSchema,
  learnerQuizAttemptSchema,
  myQuizAssignmentsResponseSchema,
  quizAnswerSyncResponseSchema,
  quizAssignmentSchema,
  quizAnalyticsSchema,
  quizCopySchema,
  quizCoursePricingSchema,
  quizDeleteResponseSchema,
  quizHistoryResponseSchema,
  quizPricingPreviewResponseSchema,
  quizResultSchema,
  quizSchema,
  quizSubmissionSchema,
  quizSummarySchema,
  restoreResultSchema,
  studentQuizReportSchema,
  type AssignQuizRequest,
  type BulkQuizAnswersRequest,
  type CreateQuizQuestionRequest,
  type CreateQuizRequest,
  type CreateQuizWithQuestionsRequest,
  type RestoreQuizRequest,
  type SetQuizCoursePricingRequest,
  type SubmitQuizAttemptRequest,
  type UpdateQuizAssignmentRequest,
  type UpdateQuizQuestionRequest,
  type UpdateQuizRequest,
  staffQuizListSchema,
} from "@veolms/contracts";

export type StaffQuizParams = Record<string, string | number | undefined>;

export const quizzesService = {
  /** The staff Quizzes page: quizzes with their lessons and results. */
  listStaff: async (params: StaffQuizParams) => {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(params))
      if (value !== undefined && value !== "") query.set(name, String(value));
    return staffQuizListSchema.parse(
      await api.get<unknown>(`/quizzes/overview?${query}`),
    );
  },
  /** The quiz library: one summary row per quiz, no questions. */
  listMine: async () =>
    quizSummarySchema.array().parse(await api.get<unknown>("/quizzes/mine")),
  get: async (id: string) =>
    quizSchema.parse(
      await api.get<unknown>(`/quizzes/${encodeURIComponent(id)}`),
    ),
  /** An empty quiz with no lesson: what a note's New quiz makes. */
  create: async (payload: CreateQuizRequest) =>
    quizSchema.parse(await api.post<unknown>("/quizzes", payload)),
  createWithQuestions: async (payload: CreateQuizWithQuestionsRequest) =>
    quizSchema.parse(await api.post<unknown>("/quizzes/complete", payload)),
  update: async (id: string, payload: UpdateQuizRequest) =>
    quizSchema.parse(
      await api.patch<unknown>(`/quizzes/${encodeURIComponent(id)}`, payload),
    ),
  deleteQuiz: async (id: string) =>
    quizDeleteResponseSchema.parse(
      await api.delete<unknown>(`/quizzes/${encodeURIComponent(id)}`),
    ),
  restoreQuiz: async (id: string, payload: RestoreQuizRequest) =>
    restoreResultSchema.parse(
      await api.post<unknown>(
        `/quizzes/${encodeURIComponent(id)}/restore`,
        payload,
      ),
    ),
  addQuestion: async (id: string, payload: CreateQuizQuestionRequest) =>
    quizSchema.parse(
      await api.post<unknown>(
        `/quizzes/${encodeURIComponent(id)}/questions`,
        payload,
      ),
    ),
  updateQuestion: async (
    quizId: string,
    questionId: string,
    payload: UpdateQuizQuestionRequest,
  ) =>
    quizSchema.parse(
      await api.patch<unknown>(
        `/quizzes/${encodeURIComponent(quizId)}/questions/${encodeURIComponent(questionId)}`,
        payload,
      ),
    ),
  deleteQuestion: async (quizId: string, questionId: string) =>
    quizDeleteResponseSchema.parse(
      await api.delete<unknown>(
        `/quizzes/${encodeURIComponent(quizId)}/questions/${encodeURIComponent(questionId)}`,
      ),
    ),
  restoreQuestion: async (quizId: string, questionId: string) =>
    restoreResultSchema.parse(
      await api.post<unknown>(
        `/quizzes/${encodeURIComponent(quizId)}/questions/${encodeURIComponent(questionId)}/restore`,
        {},
      ),
    ),
  /**
   * Freezes the draft questions as a version. Shown to learners unless
   * `visibility` is "draft" (attached but hidden until published).
   */
  publish: async (
    target: string | { id: string; visibility: "draft" | "published" },
  ) => {
    const { id, visibility } =
      typeof target === "string"
        ? { id: target, visibility: undefined }
        : target;
    return quizSchema.parse(
      await api.post<unknown>(
        `/quizzes/${encodeURIComponent(id)}/publish`,
        visibility ? { visibility } : {},
      ),
    );
  },
  /** Draft (hidden from learners) or published, wherever it is attached. */
  setStatus: async ({
    id,
    status,
  }: {
    id: string;
    status: "draft" | "published";
  }) =>
    quizSchema.parse(
      await api.patch<unknown>(`/quizzes/${encodeURIComponent(id)}/status`, {
        status,
      }),
    ),
  assign: async (
    courseId: string,
    lessonId: string,
    payload: AssignQuizRequest,
  ) =>
    quizAssignmentSchema.parse(
      await api.post<unknown>(
        `/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}/quiz-assignment`,
        payload,
      ),
    ),
  listCourseAssignments: async (courseId: string) =>
    courseQuizAssignmentsResponseSchema.parse(
      await api.get<unknown>(
        `/courses/${encodeURIComponent(courseId)}/quiz-assignments`,
      ),
    ),
  updateAssignment: async (id: string, payload: UpdateQuizAssignmentRequest) =>
    quizAssignmentSchema.parse(
      await api.patch<unknown>(
        `/quiz-assignments/${encodeURIComponent(id)}`,
        payload,
      ),
    ),
  /** One quiz price per course; every quiz attached to the course shares it. */
  getCoursePricing: async (courseId: string) =>
    quizCoursePricingSchema.parse(
      await api.get<unknown>(
        `/courses/${encodeURIComponent(courseId)}/quiz-pricing`,
      ),
    ),
  setCoursePricing: async (
    courseId: string,
    payload: SetQuizCoursePricingRequest,
  ) =>
    quizCoursePricingSchema.parse(
      await api.put<unknown>(
        `/courses/${encodeURIComponent(courseId)}/quiz-pricing`,
        payload,
      ),
    ),
  deleteAssignment: async (id: string) =>
    quizDeleteResponseSchema.parse(
      await api.delete<unknown>(`/quiz-assignments/${encodeURIComponent(id)}`),
    ),
  listMineAssignments: async () =>
    myQuizAssignmentsResponseSchema.parse(
      await api.get<unknown>("/me/quizzes"),
    ),
  start: async (assignmentId: string) =>
    learnerQuizAttemptSchema.parse(
      await api.post<unknown>(
        `/quiz-assignments/${encodeURIComponent(assignmentId)}/attempts`,
        {},
      ),
    ),
  /** The quiz to take without internet (see kept-quizzes.ts). */
  getCopy: async (assignmentId: string) =>
    quizCopySchema.parse(
      await api.get<unknown>(
        `/quiz-assignments/${encodeURIComponent(assignmentId)}/copy`,
      ),
    ),
  getAttempt: async (attemptId: string) =>
    learnerQuizAttemptSchema.parse(
      await api.get<unknown>(`/quiz-attempts/${encodeURIComponent(attemptId)}`),
    ),
  saveAnswers: async (attemptId: string, payload: BulkQuizAnswersRequest) => {
    const input = bulkQuizAnswersRequestSchema.parse(payload);
    return quizAnswerSyncResponseSchema.parse(
      await api.put<unknown>(
        `/quiz-attempts/${encodeURIComponent(attemptId)}/answers`,
        input,
      ),
    );
  },
  /**
   * Hands the attempt in. `allowIncomplete` is "Submit anyway": blank and
   * too-short answers then score 0 instead of stopping the submit.
   */
  submit: async ({
    attemptId,
    allowIncomplete,
  }: { attemptId: string } & NonNullable<SubmitQuizAttemptRequest>) =>
    quizResultSchema.parse(
      await api.post<unknown>(
        `/quiz-attempts/${encodeURIComponent(attemptId)}/submit`,
        allowIncomplete ? { allowIncomplete: true } : {},
      ),
    ),
  getResult: async (attemptId: string) =>
    quizResultSchema.parse(
      await api.get<unknown>(
        `/quiz-attempts/${encodeURIComponent(attemptId)}/result`,
      ),
    ),
  history: async () =>
    quizHistoryResponseSchema.parse(
      await api.get<unknown>("/me/quizzes/history"),
    ),
  assignmentAnalytics: async (assignmentId: string) =>
    quizAnalyticsSchema.parse(
      await api.get<unknown>(
        `/quiz-assignments/${encodeURIComponent(assignmentId)}/analytics`,
      ),
    ),
  /** One student's attempt, answer by answer; the newest unless `attemptId` is given. */
  submission: async (
    assignmentId: string,
    studentId: string,
    attemptId?: string,
  ) =>
    quizSubmissionSchema.parse(
      await api.get<unknown>(
        `/quiz-assignments/${encodeURIComponent(assignmentId)}/students/${encodeURIComponent(studentId)}/submission`,
        attemptId ? { params: { attemptId } } : undefined,
      ),
    ),
  courseAnalytics: async (courseId: string) =>
    courseQuizAnalyticsSchema.parse(
      await api.get<unknown>(
        `/courses/${encodeURIComponent(courseId)}/quiz-analytics`,
      ),
    ),
  studentReport: async (studentId: string) =>
    studentQuizReportSchema.parse(
      await api.get<unknown>(
        `/students/${encodeURIComponent(studentId)}/quiz-report`,
      ),
    ),
  getPricingPreview: async (courseId: string, assignmentId: string) =>
    quizPricingPreviewResponseSchema.parse(
      await api.get<unknown>(
        `/courses/${encodeURIComponent(courseId)}/quiz-assignments/${encodeURIComponent(assignmentId)}/pricing-preview`,
      ),
    ),
};

/** One lesson's results, with every student who can take the quiz. */
export type AssignmentAnalytics = Awaited<
  ReturnType<typeof quizzesService.assignmentAnalytics>
>;
