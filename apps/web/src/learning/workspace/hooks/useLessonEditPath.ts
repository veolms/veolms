import { useCallback } from "react";
import { getLessonEditPath } from "../../../courses/courseEditorRouting";
import { CURRICULUM_PERMISSIONS } from "../../../courses/course-editor/curriculumPermissions";
import { isLearnerView } from "../../../lib/learner-view";
import { useCapabilities } from "../../../services/authorization/authorization.queries";
import { getUserRoles, isStaffRole } from "../../../shell/workspaceRole";

/** The part of the Edit lesson page a way in opens it on. */
export type LessonEditPart = "content" | "notes";

/**
 * For those who may edit a course's lessons: the Edit lesson page of a
 * lesson, opened on one part. Only for someone who may change the
 * curriculum or its lessons (a curriculum permission that covers this
 * course, as the course cards decide it; an admin holds them all), and
 * never in Student view, which shows the page as a learner sees it. Null
 * when there is no such way in.
 */
export function useLessonEditHrefOf({
  user,
  course,
}: {
  user: unknown;
  course: { id: string; creatorId?: string | null } | null | undefined;
}): ((lessonId: string, part: LessonEditPart) => string) | null {
  const roles = getUserRoles(user);
  const learnerView = isLearnerView();
  const capabilities = useCapabilities({
    enabled: isStaffRole(roles) && !learnerView,
  });
  const courseId = course?.id;
  const mayEdit =
    !learnerView &&
    course != null &&
    Boolean(courseId) &&
    CURRICULUM_PERMISSIONS.some((permission) =>
      capabilities.canOnCourse(permission, course),
    );
  const hrefOf = useCallback(
    (lessonId: string, part: LessonEditPart) =>
      getLessonEditPath(courseId ?? "", lessonId, part),
    [courseId],
  );
  return mayEdit ? hrefOf : null;
}

/**
 * Where the lesson page's "Edit" goes: this lesson's Edit lesson page, on
 * the part asked for. The same gate as `useLessonEditHrefOf`; null when
 * there is no such link.
 */
export function useLessonEditPath({
  user,
  course,
  lessonId,
}: {
  user: unknown;
  course: { id: string; creatorId?: string | null } | null | undefined;
  lessonId: string | undefined;
}): ((part: LessonEditPart) => string) | null {
  const hrefOf = useLessonEditHrefOf({ user, course });
  const partHref = useCallback(
    (part: LessonEditPart) =>
      hrefOf && lessonId ? hrefOf(lessonId, part) : "",
    [hrefOf, lessonId],
  );
  return hrefOf && lessonId ? partHref : null;
}
