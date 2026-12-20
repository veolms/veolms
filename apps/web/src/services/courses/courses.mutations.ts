import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  CourseForensicWatermark,
  Category,
  LessonContentKind,
  LessonContentsResponse,
  SetLessonContentRequest,
  CourseAccessRule,
  CourseBasicsResponse,
  CourseCreatedResponse,
  CourseDeleteResponse,
  CourseEditorDataResponse,
  CoursePricing,
  CourseSettings,
  CourseStatusResponse,
  CourseIncludeItem,
  CourseIncludeOption,
  LinkedCoursesListResponse,
  PartialAccessListResponse,
  CreatePartialAccessRequest,
  UpdatePartialAccessRequest,
  CreateCategoryRequest,
  CreateCourseIncludeOptionRequest,
  CreateCourseIncludeRequest,
  CreateCourseLessonRequest,
  CreateLessonResourceRequest,
  CreateCourseRequest,
  CreateCourseSectionRequest,
  MyCoursesListResponse,
  ReorderCourseIncludesRequest,
  ReorderCoursesResponse,
  ReorderLessonsRequest,
  ReorderSectionsRequest,
  RestoreResult,
  RestoreCourseResponse,
  LessonResource,
  UpdateCourseAccessRuleRequest,
  UpdateCourseBasicsRequest,
  UpdateCourseIncludeOptionRequest,
  UpdateCourseIncludeRequest,
  UpdateCourseLessonRequest,
  UpdateCoursePricingRequest,
  UpdateCourseSectionRequest,
  UpdateCourseSettingsRequest,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { homeKeys } from "../home/home.keys";
import { courseKeys } from "./courses.keys";
import { coursesService } from "./courses.service";

/**
 * What learners see of a course, and the state of its public page rebuild.
 *
 * Overviews are cached under the slug on learner screens and under the id
 * in the editor, so an edit that refreshed only the id entry left the
 * public page showing the old curriculum — and edits to pricing, settings,
 * access rules, includes and resources refreshed neither.
 */
function invalidateCoursePublicViews(
  queryClient: QueryClient,
  courseId: string,
) {
  void queryClient.invalidateQueries({ queryKey: courseKeys.overviews() });
  void queryClient.invalidateQueries({
    queryKey: courseKeys.staticPageRefresh(courseId),
  });
}

export function useCreateCourse() {
  const queryClient = useQueryClient();

  return useMutation<CourseCreatedResponse, ApiError, CreateCourseRequest>({
    mutationFn: (payload) => coursesService.createCourse(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: courseKeys.mine() });
      queryClient.invalidateQueries({ queryKey: courseKeys.lists() });
    },
  });
}

export function useRetryCourseStaticPageRefresh() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (courseId: string) =>
      coursesService.retryStaticPageRefresh(courseId),
    onSuccess: (status, courseId) => {
      queryClient.setQueryData(courseKeys.staticPageRefresh(courseId), status);
    },
  });
}

export function useUpdateCourseBasics() {
  const queryClient = useQueryClient();

  return useMutation<
    CourseBasicsResponse,
    ApiError,
    { id: string; payload: UpdateCourseBasicsRequest }
  >({
    mutationFn: ({ id, payload }) =>
      coursesService.updateCourseBasics(id, payload),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.id),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.id),
      });
      queryClient.invalidateQueries({ queryKey: courseKeys.mine() });
      queryClient.invalidateQueries({ queryKey: courseKeys.lists() });
      queryClient.invalidateQueries({ queryKey: courseKeys.overviews() });
    },
  });
}

export function useDeleteCourse() {
  const queryClient = useQueryClient();

  return useMutation<CourseDeleteResponse, ApiError, string>({
    mutationFn: (courseId) => coursesService.deleteCourse(courseId),
    onSuccess: (_, courseId) => {
      queryClient.invalidateQueries({ queryKey: courseKeys.mine() });
      queryClient.invalidateQueries({ queryKey: courseKeys.lists() });
      queryClient.invalidateQueries({ queryKey: courseKeys.bin() });
      queryClient.removeQueries({ queryKey: courseKeys.editor(courseId) });
      queryClient.removeQueries({ queryKey: courseKeys.preview(courseId) });
      queryClient.removeQueries({ queryKey: courseKeys.overviews() });
    },
  });
}

export function useRestoreCourse() {
  const queryClient = useQueryClient();

  return useMutation<RestoreCourseResponse, ApiError, string>({
    mutationFn: (courseId) => coursesService.restoreCourse(courseId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: courseKeys.mine() });
      queryClient.invalidateQueries({ queryKey: courseKeys.lists() });
      queryClient.invalidateQueries({ queryKey: courseKeys.bin() });
    },
  });
}

export function useCreateCategory() {
  const queryClient = useQueryClient();

  return useMutation<Category, ApiError, CreateCategoryRequest>({
    mutationFn: (payload) => coursesService.createCategory(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: courseKeys.categories() });
    },
  });
}

export function useDeleteCategory() {
  const queryClient = useQueryClient();

  return useMutation<{ success: boolean }, ApiError, string>({
    mutationFn: (categoryId) => coursesService.deleteCategory(categoryId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: courseKeys.categories() });
    },
  });
}

export function useCreateSection() {
  const queryClient = useQueryClient();

  return useMutation<
    { id: string; title: string },
    ApiError,
    { courseId: string; payload: CreateCourseSectionRequest }
  >({
    mutationFn: ({ courseId, payload }) =>
      coursesService.createSection(courseId, payload),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}

export function useUpdateCourseSection() {
  const queryClient = useQueryClient();

  return useMutation<
    { success: boolean },
    ApiError,
    {
      courseId: string;
      sectionId: string;
      payload: UpdateCourseSectionRequest;
    }
  >({
    mutationFn: ({ courseId, sectionId, payload }) =>
      coursesService.updateSection(courseId, sectionId, payload),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}
export const useUpdateSection = useUpdateCourseSection;

export function useDeleteCourseSection() {
  const queryClient = useQueryClient();

  return useMutation<
    { success: boolean },
    ApiError,
    { courseId: string; sectionId: string }
  >({
    mutationFn: ({ courseId, sectionId }) =>
      coursesService.deleteSection(courseId, sectionId),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}
export const useDeleteSection = useDeleteCourseSection;

export function useReorderCourseSections() {
  const queryClient = useQueryClient();

  return useMutation<
    { success: boolean },
    ApiError,
    { courseId: string; payload: ReorderSectionsRequest },
    { previousEditorData?: CourseEditorDataResponse }
  >({
    mutationFn: ({ courseId, payload }) =>
      coursesService.reorderSections(courseId, payload),
    onMutate: async ({ courseId, payload }) => {
      await queryClient.cancelQueries({
        queryKey: courseKeys.editor(courseId),
      });

      const previousEditorData =
        queryClient.getQueryData<CourseEditorDataResponse>(
          courseKeys.editor(courseId),
        );

      if (previousEditorData && previousEditorData.sections) {
        const sectionOrderMap = new Map(
          payload.orderedSectionIds.map((id, index) => [id, index]),
        );
        const sortedSections = [...previousEditorData.sections]
          .sort((a, b) => {
            const posA = sectionOrderMap.get(a.id) ?? a.position;
            const posB = sectionOrderMap.get(b.id) ?? b.position;
            return posA - posB;
          })
          .map((sec, idx) => ({
            ...sec,
            position: idx,
          }));

        queryClient.setQueryData<CourseEditorDataResponse>(
          courseKeys.editor(courseId),
          {
            ...previousEditorData,
            course: {
              ...previousEditorData.course,
              version: (previousEditorData.course.version || 1) + 1,
            },
            sections: sortedSections,
          },
        );
      }

      return { previousEditorData };
    },
    onError: (_err, variables, context) => {
      if (context?.previousEditorData) {
        queryClient.setQueryData(
          courseKeys.editor(variables.courseId),
          context.previousEditorData,
        );
      }
    },
    onSettled: (_, __, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}
export const useReorderSections = useReorderCourseSections;

export function useCreateLesson() {
  const queryClient = useQueryClient();

  return useMutation<
    { id: string },
    ApiError,
    {
      courseId: string;
      sectionId: string;
      payload: CreateCourseLessonRequest;
    }
  >({
    mutationFn: ({ courseId, sectionId, payload }) =>
      coursesService.createLesson(courseId, sectionId, payload),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}

export function useUpdateCourseLesson() {
  const queryClient = useQueryClient();

  return useMutation<
    { success: boolean; detailsVersion: number },
    ApiError,
    {
      courseId: string;
      lessonId: string;
      payload: UpdateCourseLessonRequest;
    }
  >({
    mutationFn: ({ courseId, lessonId, payload }) =>
      coursesService.updateLesson(courseId, lessonId, payload),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}
export const useUpdateLesson = useUpdateCourseLesson;

/**
 * Sets, or with `payload: null` removes, what one kind of a lesson holds.
 * The answer is every kind's content after the change.
 */
export function useSetLessonContent() {
  const queryClient = useQueryClient();

  return useMutation<
    LessonContentsResponse,
    ApiError,
    {
      courseId: string;
      lessonId: string;
      contentType: LessonContentKind;
      payload: SetLessonContentRequest | null;
    }
  >({
    mutationFn: ({ courseId, lessonId, contentType, payload }) =>
      payload
        ? coursesService.setLessonContent(
            courseId,
            lessonId,
            contentType,
            payload,
          )
        : coursesService.clearLessonContent(courseId, lessonId, contentType),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}

export function useDeleteCourseLesson() {
  const queryClient = useQueryClient();

  return useMutation<
    { success: boolean },
    ApiError,
    { courseId: string; lessonId: string }
  >({
    mutationFn: ({ courseId, lessonId }) =>
      coursesService.deleteLesson(courseId, lessonId),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}
export const useDeleteLesson = useDeleteCourseLesson;

export function useCreateLessonResource() {
  const queryClient = useQueryClient();

  return useMutation<
    LessonResource,
    ApiError,
    {
      courseId: string;
      lessonId: string;
      payload: CreateLessonResourceRequest;
    }
  >({
    mutationFn: ({ courseId, lessonId, payload }) =>
      coursesService.createLessonResource(courseId, lessonId, payload),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}

export function useDeleteLessonResource() {
  const queryClient = useQueryClient();

  return useMutation<
    { success: boolean },
    ApiError,
    { courseId: string; resourceId: string }
  >({
    mutationFn: ({ courseId, resourceId }) =>
      coursesService.deleteLessonResource(courseId, resourceId),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}

export function useRestoreLessonResource() {
  const queryClient = useQueryClient();

  return useMutation<
    RestoreResult,
    ApiError,
    { courseId: string; resourceId: string }
  >({
    mutationFn: ({ courseId, resourceId }) =>
      coursesService.restoreLessonResource(courseId, resourceId),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}

export function useReorderSectionLessons() {
  const queryClient = useQueryClient();

  return useMutation<
    { success: boolean },
    ApiError,
    {
      courseId: string;
      sectionId: string;
      payload: ReorderLessonsRequest;
    },
    { previousEditorData?: CourseEditorDataResponse }
  >({
    mutationFn: ({ courseId, sectionId, payload }) =>
      coursesService.reorderLessons(courseId, sectionId, payload),
    onMutate: async ({ courseId, sectionId, payload }) => {
      await queryClient.cancelQueries({
        queryKey: courseKeys.editor(courseId),
      });

      const previousEditorData =
        queryClient.getQueryData<CourseEditorDataResponse>(
          courseKeys.editor(courseId),
        );

      if (previousEditorData && previousEditorData.sections) {
        const lessonOrderMap = new Map(
          payload.orderedLessonIds.map((id, index) => [id, index]),
        );
        // Lessons named from other sections move into this one.
        const incomingLessons = previousEditorData.sections.flatMap((sec) =>
          sec.id === sectionId
            ? []
            : (sec.lessons || []).filter((les) => lessonOrderMap.has(les.id)),
        );
        const updatedSections = previousEditorData.sections.map((sec) => {
          if (sec.id !== sectionId) {
            if (!(sec.lessons || []).some((les) => lessonOrderMap.has(les.id)))
              return sec;
            return {
              ...sec,
              lessons: (sec.lessons || [])
                .filter((les) => !lessonOrderMap.has(les.id))
                .map((les, idx) => ({ ...les, position: idx })),
            };
          }
          const sortedLessons = [
            ...(sec.lessons || []),
            ...incomingLessons,
          ].sort((a, b) => {
            const posA = lessonOrderMap.get(a.id) ?? a.position;
            const posB = lessonOrderMap.get(b.id) ?? b.position;
            return posA - posB;
          });
          return {
            ...sec,
            lessons: sortedLessons.map((les, idx) => ({
              ...les,
              position: idx,
            })),
          };
        });

        queryClient.setQueryData<CourseEditorDataResponse>(
          courseKeys.editor(courseId),
          {
            ...previousEditorData,
            course: {
              ...previousEditorData.course,
              version: (previousEditorData.course.version || 1) + 1,
            },
            sections: updatedSections,
          },
        );
      }

      return { previousEditorData };
    },
    onError: (_err, variables, context) => {
      if (context?.previousEditorData) {
        queryClient.setQueryData(
          courseKeys.editor(variables.courseId),
          context.previousEditorData,
        );
      }
    },
    onSettled: (_, __, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}
export const useReorderLessons = useReorderSectionLessons;

export function useUpsertAccessRules() {
  const queryClient = useQueryClient();

  return useMutation<
    CourseAccessRule,
    ApiError,
    { courseId: string; payload: UpdateCourseAccessRuleRequest }
  >({
    mutationFn: ({ courseId, payload }) =>
      coursesService.upsertAccessRules(courseId, payload),
    onSuccess: (data, variables) => {
      queryClient.setQueryData<CourseEditorDataResponse>(
        courseKeys.editor(variables.courseId),
        (old) => {
          if (!old) return old;
          return {
            ...old,
            accessRules: data,
          };
        },
      );
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}
export const useUpsertCourseAccessRules = useUpsertAccessRules;

export function useUpsertSettings() {
  const queryClient = useQueryClient();

  return useMutation<
    CourseSettings,
    ApiError,
    { courseId: string; payload: UpdateCourseSettingsRequest }
  >({
    mutationFn: ({ courseId, payload }) =>
      coursesService.upsertSettings(courseId, payload),
    onSuccess: (data, variables) => {
      queryClient.setQueryData<CourseEditorDataResponse>(
        courseKeys.editor(variables.courseId),
        (old) => {
          if (!old) return old;
          return {
            ...old,
            settings: {
              ...(old.settings || ({} as CourseSettings)),
              ...variables.payload,
            },
          };
        },
      );
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}
export const useUpsertCourseSettings = useUpsertSettings;

export function useUpsertPricing() {
  const queryClient = useQueryClient();

  return useMutation<
    CoursePricing,
    ApiError,
    { courseId: string; payload: UpdateCoursePricingRequest }
  >({
    mutationFn: ({ courseId, payload }) =>
      coursesService.upsertPricing(courseId, payload),
    onSuccess: (data, variables) => {
      queryClient.setQueryData<CourseEditorDataResponse>(
        courseKeys.editor(variables.courseId),
        (old) => {
          if (!old) return old;
          return {
            ...old,
            pricing: data,
          };
        },
      );
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}
export const useUpsertCoursePricing = useUpsertPricing;

export function usePublishCourse() {
  const queryClient = useQueryClient();

  return useMutation<
    CourseStatusResponse,
    ApiError,
    { courseId: string; notifyLearners: boolean }
  >({
    mutationFn: ({ courseId, notifyLearners }) =>
      coursesService.publishCourse(courseId, notifyLearners),
    onSuccess: (updatedCourse) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(updatedCourse.id),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(updatedCourse.id),
      });
      queryClient.invalidateQueries({ queryKey: courseKeys.mine() });
      queryClient.invalidateQueries({ queryKey: courseKeys.lists() });
      queryClient.invalidateQueries({
        queryKey: courseKeys.validation(updatedCourse.id),
      });
      queryClient.invalidateQueries({ queryKey: courseKeys.overviews() });
    },
  });
}

/** "Send notification": tells a published course's learners about it. */
export function useNotifyCourseLearners() {
  return useMutation<{ queued: true }, ApiError, string>({
    mutationFn: (courseId) => coursesService.notifyCourseLearners(courseId),
  });
}

export function useUnpublishCourse() {
  const queryClient = useQueryClient();

  return useMutation<CourseStatusResponse, ApiError, string>({
    mutationFn: (courseId) => coursesService.unpublishCourse(courseId),
    onSuccess: (updatedCourse) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(updatedCourse.id),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(updatedCourse.id),
      });
      queryClient.invalidateQueries({ queryKey: courseKeys.mine() });
      queryClient.invalidateQueries({ queryKey: courseKeys.lists() });
      queryClient.invalidateQueries({
        queryKey: courseKeys.validation(updatedCourse.id),
      });
      queryClient.invalidateQueries({ queryKey: courseKeys.overviews() });
    },
  });
}

export function useCreateCourseInclude() {
  const queryClient = useQueryClient();

  return useMutation<
    CourseIncludeItem,
    ApiError,
    { courseId: string; payload: CreateCourseIncludeRequest }
  >({
    mutationFn: ({ courseId, payload }) =>
      coursesService.createInclude(courseId, payload),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}

export function useUpdateCourseInclude() {
  const queryClient = useQueryClient();

  return useMutation<
    CourseIncludeItem,
    ApiError,
    { courseId: string; includeId: string; payload: UpdateCourseIncludeRequest }
  >({
    mutationFn: ({ courseId, includeId, payload }) =>
      coursesService.updateInclude(courseId, includeId, payload),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}

export function useDeleteCourseInclude() {
  const queryClient = useQueryClient();

  return useMutation<
    { success: boolean },
    ApiError,
    { courseId: string; includeId: string }
  >({
    mutationFn: ({ courseId, includeId }) =>
      coursesService.deleteInclude(courseId, includeId),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}

export function useReorderCourseIncludes() {
  const queryClient = useQueryClient();

  return useMutation<
    { success: boolean },
    ApiError,
    { courseId: string; payload: ReorderCourseIncludesRequest }
  >({
    mutationFn: ({ courseId, payload }) =>
      coursesService.reorderIncludes(courseId, payload),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: courseKeys.editor(variables.courseId),
      });
      queryClient.invalidateQueries({
        queryKey: courseKeys.preview(variables.courseId),
      });
      invalidateCoursePublicViews(queryClient, variables.courseId);
    },
  });
}

/** Turns the course's forensic watermark on or off (before its first video). */
export function useSetCourseForensicWatermark(courseId: string) {
  const queryClient = useQueryClient();

  return useMutation<CourseForensicWatermark, ApiError, boolean>({
    mutationFn: (enabled) =>
      coursesService.setForensicWatermark(courseId, { enabled }),
    onSuccess: (data) => {
      queryClient.setQueryData(courseKeys.forensicWatermark(courseId), data);
    },
    // Refused: the course got a video or Veo Media went away; show why.
    onError: () => {
      void queryClient.invalidateQueries({
        queryKey: courseKeys.forensicWatermark(courseId),
      });
    },
  });
}

/** Links or unlinks a course; the response is the course's new list. */
/**
 * Creates, changes or deletes a part of a course sold on its own. A change
 * of sections reaches its learners straight away.
 */
export function useSavePartialAccess() {
  const queryClient = useQueryClient();

  return useMutation<
    PartialAccessListResponse,
    ApiError,
    | {
        courseId: string;
        action: "create";
        payload: CreatePartialAccessRequest;
      }
    | {
        courseId: string;
        action: "update";
        partialCourseId: string;
        payload: UpdatePartialAccessRequest;
      }
    | { courseId: string; action: "delete"; partialCourseId: string }
  >({
    mutationFn: (variables) =>
      variables.action === "create"
        ? coursesService.createPartialAccess(
            variables.courseId,
            variables.payload,
          )
        : variables.action === "update"
          ? coursesService.updatePartialAccess(
              variables.courseId,
              variables.partialCourseId,
              variables.payload,
            )
          : coursesService.deletePartialAccess(
              variables.courseId,
              variables.partialCourseId,
            ),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        courseKeys.partialAccess(variables.courseId),
        data,
      );
      // The coupon builder's list and the link pages show them too.
      void queryClient.invalidateQueries({
        queryKey: courseKeys.partialAccessOptions(),
      });
      void queryClient.invalidateQueries({
        queryKey: [...courseKeys.all, "offer"],
      });
    },
  });
}

export function useSetLinkedCourse() {
  const queryClient = useQueryClient();

  return useMutation<
    LinkedCoursesListResponse,
    ApiError,
    { courseId: string; linkedCourseId: string; linked: boolean }
  >({
    mutationFn: ({ courseId, linkedCourseId, linked }) =>
      linked
        ? coursesService.addLinkedCourse(courseId, linkedCourseId)
        : coursesService.removeLinkedCourse(courseId, linkedCourseId),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(
        courseKeys.linkedCourses(variables.courseId),
        data,
      );
    },
  });
}

/**
 * Saves the order an admin put the courses in. The admin's list shows the
 * new order at once and goes back to the old one if saving fails; every
 * list of courses is asked for again afterwards.
 */
export function useReorderCourses() {
  const queryClient = useQueryClient();

  return useMutation<
    ReorderCoursesResponse,
    ApiError,
    readonly string[],
    { previous: MyCoursesListResponse | undefined }
  >({
    mutationFn: (courseIds) =>
      coursesService.reorderCourses({ courseIds: [...courseIds] }),
    onMutate: async (courseIds) => {
      await queryClient.cancelQueries({ queryKey: courseKeys.mine() });
      const previous = queryClient.getQueryData<MyCoursesListResponse>(
        courseKeys.mine(),
      );
      if (previous) {
        const place = new Map(courseIds.map((id, index) => [id, index]));
        queryClient.setQueryData<MyCoursesListResponse>(courseKeys.mine(), {
          courses: previous.courses
            .map((course) => ({
              ...course,
              sortPosition: place.get(course.id) ?? null,
            }))
            .sort(
              (a, b) =>
                (a.sortPosition ?? Number.POSITIVE_INFINITY) -
                (b.sortPosition ?? Number.POSITIVE_INFINITY),
            ),
        });
      }
      return { previous };
    },
    onError: (_error, _courseIds, context) => {
      if (context?.previous) {
        queryClient.setQueryData(courseKeys.mine(), context.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: courseKeys.mine() });
      // The catalogue, its pages and the course options.
      void queryClient.invalidateQueries({ queryKey: courseKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: homeKeys.all });
    },
  });
}

/** A creator's own options: every change refreshes their list. */
export function useCreateCourseIncludeOption() {
  const queryClient = useQueryClient();
  return useMutation<
    CourseIncludeOption,
    ApiError,
    CreateCourseIncludeOptionRequest
  >({
    mutationFn: (payload) => coursesService.createIncludeOption(payload),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: courseKeys.includeOptionsAll(),
      }),
  });
}

export function useUpdateCourseIncludeOption() {
  const queryClient = useQueryClient();
  return useMutation<
    CourseIncludeOption,
    ApiError,
    { optionId: string; payload: UpdateCourseIncludeOptionRequest }
  >({
    mutationFn: ({ optionId, payload }) =>
      coursesService.updateIncludeOption(optionId, payload),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: courseKeys.includeOptionsAll(),
      }),
  });
}

export function useDeleteCourseIncludeOption() {
  const queryClient = useQueryClient();
  return useMutation<{ success: boolean }, ApiError, string>({
    mutationFn: (optionId) => coursesService.deleteIncludeOption(optionId),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: courseKeys.includeOptionsAll(),
      }),
  });
}
