import { coursePublicCurriculumSchema } from "@veolms/contracts";
import { api } from "../../lib/api-client";
import { staticCurriculumUrl } from "../../courses/staticCurriculum";
import type { HeroVideoPlayback, VideoPlaybackToken } from "@veolms/contracts";
import type {
  CourseForensicWatermark,
  UpdateCourseForensicWatermarkRequest,
  Category,
  CourseAccessListResponse,
  CourseAccessResponse,
  CourseAccessRule,
  CoursePublicCurriculum,
  CourseBasicsResponse,
  CourseCreatedResponse,
  CourseDeleteResponse,
  CourseEditorDataResponse,
  CourseOverviewResponse,
  CourseStaticPageRefreshStatusResponse,
  CourseStatusResponse,
  CourseListResponse,
  CourseListQuery,
  CourseOptionsResponse,
  CoursePricing,
  CourseSettings,
  CourseSummary,
  CourseValidationResponse,
  LessonDescriptionResponse,
  LessonSearchResponse,
  LessonContentKind,
  LessonContentsResponse,
  LessonMediaLinkResponse,
  SetLessonContentRequest,
  CourseIncludeItem,
  CourseIncludeOption,
  CourseIncludeOptionsListResponse,
  CourseIncludesListResponse,
  CreateCategoryRequest,
  CreateCourseIncludeOptionRequest,
  CreateCourseIncludeRequest,
  CreateCourseLessonRequest,
  CreateLessonResourceRequest,
  CreateCourseRequest,
  CreateCourseSectionRequest,
  DeletedCoursesListResponse,
  DeletedCoursesQuery,
  LinkedCoursesListResponse,
  PartialAccessListResponse,
  PartialAccessOffer,
  PartialAccessOptionsResponse,
  CreatePartialAccessRequest,
  UpdatePartialAccessRequest,
  MyCoursesListResponse,
  PublicCourse,
  LessonResource,
  LessonResourceDownloadResponse,
  ReorderCourseIncludesRequest,
  ReorderCoursesRequest,
  ReorderCoursesResponse,
  ReorderLessonsRequest,
  ReorderSectionsRequest,
  RestoreCourseResponse,
  RestoreResult,
  UpdateCourseAccessRuleRequest,
  UpdateCourseBasicsRequest,
  UpdateCourseIncludeOptionRequest,
  UpdateCourseIncludeRequest,
  UpdateCourseLessonRequest,
  UpdateCoursePricingRequest,
  UpdateCourseSectionRequest,
  UpdateCourseSettingsRequest,
  ThingUses,
  ThingUsesKind,
} from "@veolms/contracts";

/** The most courses the API returns in one catalogue request. */
const COURSE_LIST_PAGE_SIZE = 60;
/** Far more pages than any catalogue has; only guards against a cursor that never ends. */
const MAX_COURSE_LIST_PAGES = 50;

export const coursesService = {
  list: (params?: CourseListQuery): Promise<CourseListResponse> => {
    return api.get<CourseListResponse>("/courses", {
      params,
      // Keep an unavailable API from leaving the catalogue skeleton mounted
      // indefinitely. The local API responds in well under a second.
      timeout: 5_000,
    });
  },

  /** Where the words are said in the course's lessons. */
  searchLessons: (
    idOrSlug: string,
    q: string,
    signal?: AbortSignal,
  ): Promise<LessonSearchResponse> =>
    api.get<LessonSearchResponse>(
      `/courses/${encodeURIComponent(idOrSlug)}/lesson-search`,
      { params: { q }, signal },
    ),

  /**
   * The whole published catalogue. One request returns at most 60 courses
   * and a cursor for the rest. Screens that filter the catalogue in the
   * browser used to read that first page only, so in an academy with more
   * than 60 courses the newer ones never appeared in them.
   */
  listAll: async (): Promise<{ courses: CourseSummary[] }> => {
    const courses: CourseSummary[] = [];
    const followedCursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < MAX_COURSE_LIST_PAGES; page += 1) {
      const response = await coursesService.list({
        limit: COURSE_LIST_PAGE_SIZE,
        ...(cursor ? { cursor } : {}),
      });
      courses.push(...response.courses);
      cursor = response.nextCursor;
      if (!cursor || followedCursors.has(cursor)) break;
      followedCursors.add(cursor);
    }
    return { courses };
  },

  listOptions: (): Promise<CourseOptionsResponse> =>
    api.get<CourseOptionsResponse>("/courses/options"),

  getBySlug: (slug: string): Promise<PublicCourse> => {
    return api.get<PublicCourse>(`/courses/${encodeURIComponent(slug)}`);
  },

  getOverview: (idOrSlug: string): Promise<CourseOverviewResponse> => {
    return api.get<CourseOverviewResponse>(
      `/courses/${encodeURIComponent(idOrSlug)}/overview`,
    );
  },

  /** What the viewer may do with one course: never cached anywhere. */
  getAccess: (idOrSlug: string): Promise<CourseAccessResponse> =>
    api.get<CourseAccessResponse>(
      `/courses/${encodeURIComponent(idOrSlug)}/access`,
    ),
  /** The same for every published course, for the catalogue's cards. */
  listAccess: (): Promise<CourseAccessListResponse> =>
    api.get<CourseAccessListResponse>("/courses/access"),
  /** A published course as every visitor sees it, from the API. */
  getPublicCurriculum: (idOrSlug: string): Promise<CoursePublicCurriculum> =>
    api.get<CoursePublicCurriculum>(
      `/courses/${encodeURIComponent(idOrSlug)}/curriculum`,
    ),
  /**
   * The same, as the site was built with it: a file served with the site's
   * own pages, not an API call. Null when this build has no such file (a
   * course published since, or the dev server), and for a copy of another
   * version than the one asked for.
   */
  /**
   * `version` null: whichever copy the site was built with. The request is
   * the one a lesson page's head preloads (`as="fetch"`, crossorigin
   * anonymous: same-origin credentials), so the two are one download.
   */
  getStaticCurriculum: async (
    courseSlug: string,
    version: string | null,
  ): Promise<CoursePublicCurriculum | null> => {
    const response = await fetch(staticCurriculumUrl(courseSlug, version));
    if (!response.ok) return null;
    const parsed = coursePublicCurriculumSchema.safeParse(
      await response.json().catch(() => null),
    );
    if (!parsed.success) return null;
    if (version !== null && parsed.data.version !== version) return null;
    return parsed.data;
  },
  getLessonDescription: (
    courseId: string,
    lessonId: string,
  ): Promise<LessonDescriptionResponse> =>
    api.get<LessonDescriptionResponse>(
      `/courses/${courseId}/lessons/${lessonId}/description`,
    ),

  getStaticPageRefreshStatus: (
    courseId: string,
  ): Promise<CourseStaticPageRefreshStatusResponse> =>
    api.get<CourseStaticPageRefreshStatusResponse>(
      `/courses/${courseId}/static-page-refresh`,
    ),

  retryStaticPageRefresh: (
    courseId: string,
  ): Promise<CourseStaticPageRefreshStatusResponse> =>
    api.post<CourseStaticPageRefreshStatusResponse>(
      `/courses/${courseId}/static-page-refresh/retry`,
    ),

  listMyCourses: (): Promise<MyCoursesListResponse> => {
    return api.get<MyCoursesListResponse>("/courses/mine");
  },

  /** Every listed course, first to last: the order every list shows. */
  reorderCourses: (
    payload: ReorderCoursesRequest,
  ): Promise<ReorderCoursesResponse> => {
    return api.put<ReorderCoursesResponse>("/courses/order", payload);
  },

  listDeletedCourses: (
    params?: DeletedCoursesQuery,
  ): Promise<DeletedCoursesListResponse> => {
    return api.get<DeletedCoursesListResponse>("/bin/courses", { params });
  },

  restoreCourse: (id: string): Promise<RestoreCourseResponse> => {
    return api.post<RestoreCourseResponse>(`/bin/courses/${id}/restore`);
  },

  getCourseEditor: (courseId: string): Promise<CourseEditorDataResponse> => {
    return api.get<CourseEditorDataResponse>(`/courses/${courseId}/editor`);
  },

  getPreview: (courseId: string): Promise<CourseEditorDataResponse> => {
    return api.get<CourseEditorDataResponse>(`/courses/${courseId}/preview`);
  },

  getValidation: (courseId: string): Promise<CourseValidationResponse> => {
    return api.get<CourseValidationResponse>(`/courses/${courseId}/validation`);
  },

  /** What uses a quiz, lab, section, lesson or question, for its delete question. */
  getThingUses: (
    courseId: string,
    kind: ThingUsesKind,
    id: string,
  ): Promise<ThingUses> =>
    api.get<ThingUses>(`/courses/${encodeURIComponent(courseId)}/uses`, {
      params: { kind, id },
    }),

  /** `notifyLearners`: the admin ticked "Send notification" (off: nobody is told). */
  publishCourse: (
    courseId: string,
    notifyLearners = false,
  ): Promise<CourseStatusResponse> => {
    return api.post<CourseStatusResponse>(`/courses/${courseId}/publish`, {
      notifyLearners,
    });
  },

  /** "Send notification" for a published course: tells its learners. */
  notifyCourseLearners: (courseId: string): Promise<{ queued: true }> => {
    return api.post<{ queued: true }>(`/courses/${courseId}/notify-learners`);
  },

  unpublishCourse: (courseId: string): Promise<CourseStatusResponse> => {
    return api.post<CourseStatusResponse>(`/courses/${courseId}/unpublish`);
  },

  createCourse: (
    payload: CreateCourseRequest,
  ): Promise<CourseCreatedResponse> => {
    return api.post<CourseCreatedResponse>("/courses", payload);
  },

  updateCourseBasics: (
    id: string,
    payload: UpdateCourseBasicsRequest,
  ): Promise<CourseBasicsResponse> => {
    return api.patch<CourseBasicsResponse>(`/courses/${id}/basics`, payload);
  },

  /** The trailer's stream, for the course editor's preview and the overview. */
  getCourseTrailerPlayback: (idOrSlug: string): Promise<HeroVideoPlayback> => {
    return api.get<HeroVideoPlayback>(
      `/courses/${encodeURIComponent(idOrSlug)}/trailer/playback`,
    );
  },

  getCourseTrailerPlaybackToken: (
    idOrSlug: string,
  ): Promise<VideoPlaybackToken> => {
    return api.get<VideoPlaybackToken>(
      `/courses/${encodeURIComponent(idOrSlug)}/trailer/playback-token`,
    );
  },

  deleteCourse: (id: string): Promise<CourseDeleteResponse> => {
    return api.delete<CourseDeleteResponse>(`/courses/${id}`);
  },

  listCategories: (): Promise<Category[]> => {
    return api.get<Category[]>("/categories");
  },

  createCategory: (payload: CreateCategoryRequest): Promise<Category> => {
    return api.post<Category>("/categories", payload);
  },

  deleteCategory: (categoryId: string): Promise<{ success: boolean }> => {
    return api.delete<{ success: boolean }>(`/categories/${categoryId}`);
  },

  createSection: (
    courseId: string,
    payload: CreateCourseSectionRequest,
  ): Promise<{ id: string; title: string }> => {
    return api.post<{ id: string; title: string }>(
      `/courses/${courseId}/sections`,
      payload,
    );
  },

  updateSection: (
    courseId: string,
    sectionId: string,
    payload: UpdateCourseSectionRequest,
  ): Promise<{ success: boolean }> => {
    return api.patch<{ success: boolean }>(
      `/courses/${courseId}/sections/${sectionId}`,
      payload,
    );
  },

  deleteSection: (
    courseId: string,
    sectionId: string,
  ): Promise<{ success: boolean }> => {
    return api.delete<{ success: boolean }>(
      `/courses/${courseId}/sections/${sectionId}`,
    );
  },

  reorderSections: (
    courseId: string,
    payload: ReorderSectionsRequest,
  ): Promise<{ success: boolean }> => {
    return api.post<{ success: boolean }>(
      `/courses/${courseId}/sections/reorder`,
      payload,
    );
  },

  createLesson: (
    courseId: string,
    sectionId: string,
    payload: CreateCourseLessonRequest,
  ): Promise<{ id: string }> => {
    return api.post<{ id: string }>(
      `/courses/${courseId}/sections/${sectionId}/lessons`,
      payload,
    );
  },

  updateLesson: (
    courseId: string,
    lessonId: string,
    payload: UpdateCourseLessonRequest,
  ): Promise<{ success: boolean; detailsVersion: number }> => {
    return api.patch<{ success: boolean; detailsVersion: number }>(
      `/courses/${courseId}/lessons/${lessonId}`,
      payload,
    );
  },

  /** Sets what one kind of a lesson holds (see `setLessonContent`). */
  setLessonContent: (
    courseId: string,
    lessonId: string,
    contentType: LessonContentKind,
    payload: SetLessonContentRequest,
  ): Promise<LessonContentsResponse> =>
    api.put<LessonContentsResponse>(
      `/courses/${courseId}/lessons/${lessonId}/contents/${contentType}`,
      payload,
    ),

  /** Removes what one kind of a lesson holds; its file stays in the library. */
  clearLessonContent: (
    courseId: string,
    lessonId: string,
    contentType: LessonContentKind,
  ): Promise<LessonContentsResponse> =>
    api.delete<LessonContentsResponse>(
      `/courses/${courseId}/lessons/${lessonId}/contents/${contentType}`,
    ),

  /** A short-lived address of one kind's file, for its editor to preview. */
  getLessonContentLink: (
    courseId: string,
    lessonId: string,
    contentType: LessonContentKind,
  ): Promise<LessonMediaLinkResponse> =>
    api.get<LessonMediaLinkResponse>(
      `/courses/${courseId}/lessons/${lessonId}/contents/${contentType}/link`,
    ),

  /** A short-lived address of an audio or image lesson's file. */
  getLessonMediaLink: (
    courseId: string,
    lessonId: string,
  ): Promise<LessonMediaLinkResponse> =>
    api.get<LessonMediaLinkResponse>(
      `/courses/${courseId}/lessons/${lessonId}/media-link`,
    ),

  deleteLesson: (
    courseId: string,
    lessonId: string,
  ): Promise<{ success: boolean }> => {
    return api.delete<{ success: boolean }>(
      `/courses/${courseId}/lessons/${lessonId}`,
    );
  },

  reorderLessons: (
    courseId: string,
    sectionId: string,
    payload: ReorderLessonsRequest,
  ): Promise<{ success: boolean }> => {
    return api.post<{ success: boolean }>(
      `/courses/${courseId}/sections/${sectionId}/lessons/reorder`,
      payload,
    );
  },

  createLessonResource: (
    courseId: string,
    lessonId: string,
    payload: CreateLessonResourceRequest,
  ): Promise<LessonResource> => {
    return api.post<LessonResource>(
      `/courses/${courseId}/lessons/${lessonId}/resources`,
      payload,
    );
  },

  deleteLessonResource: (
    courseId: string,
    resourceId: string,
  ): Promise<{ success: boolean }> => {
    return api.delete<{ success: boolean }>(
      `/courses/${courseId}/resources/${resourceId}`,
    );
  },

  restoreLessonResource: (
    courseId: string,
    resourceId: string,
  ): Promise<RestoreResult> => {
    return api.post<RestoreResult>(
      `/courses/${courseId}/resources/${resourceId}/restore`,
      {},
    );
  },

  /**
   * Resolves the short-lived link that downloads one resource of a lesson.
   * `courseKey` is the course slug or id; the lesson is its public number.
   */
  getLessonResourceDownload: (
    courseKey: string,
    lessonNumber: number,
    resourceId: string,
  ): Promise<LessonResourceDownloadResponse> => {
    return api.get<LessonResourceDownloadResponse>(
      `/courses/${encodeURIComponent(courseKey)}/lessons/${lessonNumber}/resources/${resourceId}/download`,
    );
  },

  upsertAccessRules: (
    courseId: string,
    payload: UpdateCourseAccessRuleRequest,
  ): Promise<CourseAccessRule> => {
    return api.put<CourseAccessRule>(
      `/courses/${courseId}/access-rules`,
      payload,
    );
  },

  upsertSettings: (
    courseId: string,
    payload: UpdateCourseSettingsRequest,
  ): Promise<CourseSettings> => {
    return api.put<CourseSettings>(`/courses/${courseId}/settings`, payload);
  },

  upsertPricing: (
    courseId: string,
    payload: UpdateCoursePricingRequest,
  ): Promise<CoursePricing> => {
    return api.put<CoursePricing>(`/courses/${courseId}/pricing`, payload);
  },

  listIncludes: (courseId: string): Promise<CourseIncludesListResponse> => {
    return api.get<CourseIncludesListResponse>(`/courses/${courseId}/includes`);
  },

  createInclude: (
    courseId: string,
    payload: CreateCourseIncludeRequest,
  ): Promise<CourseIncludeItem> => {
    return api.post<CourseIncludeItem>(
      `/courses/${courseId}/includes`,
      payload,
    );
  },

  updateInclude: (
    courseId: string,
    includeId: string,
    payload: UpdateCourseIncludeRequest,
  ): Promise<CourseIncludeItem> => {
    return api.patch<CourseIncludeItem>(
      `/courses/${courseId}/includes/${includeId}`,
      payload,
    );
  },

  deleteInclude: (
    courseId: string,
    includeId: string,
  ): Promise<{ success: boolean }> => {
    return api.delete<{ success: boolean }>(
      `/courses/${courseId}/includes/${includeId}`,
    );
  },

  reorderIncludes: (
    courseId: string,
    payload: ReorderCourseIncludesRequest,
  ): Promise<{ success: boolean }> => {
    return api.post<{ success: boolean }>(
      `/courses/${courseId}/includes/reorder`,
      payload,
    );
  },

  listIncludeOptions: (): Promise<CourseIncludeOptionsListResponse> => {
    return api.get<CourseIncludeOptionsListResponse>("/course-include-options");
  },

  createIncludeOption: (
    payload: CreateCourseIncludeOptionRequest,
  ): Promise<CourseIncludeOption> => {
    return api.post<CourseIncludeOption>("/course-include-options", payload);
  },

  updateIncludeOption: (
    optionId: string,
    payload: UpdateCourseIncludeOptionRequest,
  ): Promise<CourseIncludeOption> => {
    return api.patch<CourseIncludeOption>(
      `/course-include-options/${optionId}`,
      payload,
    );
  },

  deleteIncludeOption: (optionId: string): Promise<{ success: boolean }> => {
    return api.delete<{ success: boolean }>(
      `/course-include-options/${optionId}`,
    );
  },

  listLinkedCourses: (courseId: string): Promise<LinkedCoursesListResponse> => {
    return api.get<LinkedCoursesListResponse>(
      `/courses/${courseId}/linked-courses`,
    );
  },

  addLinkedCourse: (
    courseId: string,
    linkedCourseId: string,
  ): Promise<LinkedCoursesListResponse> => {
    return api.post<LinkedCoursesListResponse>(
      `/courses/${courseId}/linked-courses`,
      { linkedCourseId },
    );
  },

  removeLinkedCourse: (
    courseId: string,
    linkedCourseId: string,
  ): Promise<LinkedCoursesListResponse> => {
    return api.delete<LinkedCoursesListResponse>(
      `/courses/${courseId}/linked-courses/${linkedCourseId}`,
    );
  },

  /** Public: a part of a course as its link's page sells it. */
  getPartialAccessOffer: (
    idOrSlug: string,
    offerSlug: string,
  ): Promise<PartialAccessOffer> => {
    return api.get<PartialAccessOffer>(
      `/course-offers/${encodeURIComponent(idOrSlug)}/${encodeURIComponent(offerSlug)}`,
    );
  },

  /** Every partial access, for a coupon to be limited to. */
  listPartialAccessOptions: (): Promise<PartialAccessOptionsResponse> => {
    return api.get<PartialAccessOptionsResponse>("/course-offers");
  },

  getForensicWatermark: (
    courseId: string,
  ): Promise<CourseForensicWatermark> => {
    return api.get<CourseForensicWatermark>(
      `/courses/${courseId}/forensic-watermark`,
    );
  },

  setForensicWatermark: (
    courseId: string,
    payload: UpdateCourseForensicWatermarkRequest,
  ): Promise<CourseForensicWatermark> => {
    return api.put<CourseForensicWatermark>(
      `/courses/${courseId}/forensic-watermark`,
      payload,
    );
  },

  listPartialAccess: (courseId: string): Promise<PartialAccessListResponse> => {
    return api.get<PartialAccessListResponse>(
      `/courses/${courseId}/partial-access`,
    );
  },

  createPartialAccess: (
    courseId: string,
    payload: CreatePartialAccessRequest,
  ): Promise<PartialAccessListResponse> => {
    return api.post<PartialAccessListResponse>(
      `/courses/${courseId}/partial-access`,
      payload,
    );
  },

  updatePartialAccess: (
    courseId: string,
    partialCourseId: string,
    payload: UpdatePartialAccessRequest,
  ): Promise<PartialAccessListResponse> => {
    return api.patch<PartialAccessListResponse>(
      `/courses/${courseId}/partial-access/${partialCourseId}`,
      payload,
    );
  },

  deletePartialAccess: (
    courseId: string,
    partialCourseId: string,
  ): Promise<PartialAccessListResponse> => {
    return api.delete<PartialAccessListResponse>(
      `/courses/${courseId}/partial-access/${partialCourseId}`,
    );
  },
};
