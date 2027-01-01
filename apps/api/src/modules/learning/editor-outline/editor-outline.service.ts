import type {
  EditorCourses,
  EditorLabFiles,
  EditorOutline,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../../lib/errors.ts";
import type { AccessService } from "../../access/index.ts";
import { isCourseOfChallenge } from "../../coding-practice/challenge/challenge.repository.ts";
import type { CodingLearnerService } from "../../coding-practice/learner/learner.service.ts";
import { hasAcademyPermission } from "../../authorization/index.ts";
import {
  createLessonContentAccess,
  findFirstPublishedLessonId,
} from "../../courses/course/lesson-content-access.ts";
import type { CourseService } from "../../courses/course/course.service.ts";
import type { LearningProgressService } from "../../learning-progress/learning-progress.service.ts";
import type { AttemptService } from "../../quizzes/attempts/attempt.service.ts";
import * as repo from "./editor-outline.repository.ts";

/** What the course's progress counts as watched to the end (the website's). */
const DONE_PERCENT = 99.5;

interface Learner {
  id: string;
  roles: readonly string[];
}

export interface EditorOutlineService {
  listCourses(userId: string): Promise<EditorCourses>;
  getOutline(user: Learner, courseId: string): Promise<EditorOutline>;
  getLabFiles(user: Learner, assignmentId: string): Promise<EditorLabFiles>;
}

/**
 * The VS Code extension's tree: the learner's courses, and a course's
 * sections and lessons with what is locked and done. Nothing is decided
 * here: the lock is the rule lesson playback applies
 * (`createLessonContentAccess`), done is the course's own progress, and the
 * quiz is the learner's own quiz list.
 */
export function createEditorOutlineService({
  database,
  courseService,
  accessService,
  learningProgressService,
  quizzes,
  coding,
}: {
  database: Kysely<Database>;
  courseService: Pick<CourseService, "findCourseById" | "getCourseContent">;
  accessService: Pick<
    AccessService,
    "getAccessScope" | "isCourseOpenToLearner" | "listAccessScopes"
  >;
  learningProgressService: Pick<LearningProgressService, "getProgress">;
  quizzes: Pick<AttemptService, "listAssignments">;
  coding: Pick<
    CodingLearnerService,
    "listCoursePractice" | "coursesWithLabs" | "editorLabFiles"
  >;
}): EditorOutlineService {
  async function listCourses(userId: string): Promise<EditorCourses> {
    const scopes = await accessService.listAccessScopes(database, userId);
    const courseIds = [...scopes.keys()];
    const [rows, withLabs] = await Promise.all([
      repo.listCourseSummaries(database, userId, courseIds, DONE_PERCENT),
      coding.coursesWithLabs(courseIds),
    ]);
    const labCourses = new Set(withLabs);
    return {
      courses: rows.map(({ done, total, ...course }) => ({
        ...course,
        progress: { done, total },
        hasLabs: labCourses.has(course.id),
      })),
    };
  }

  async function getOutline(
    user: Learner,
    courseId: string,
  ): Promise<EditorOutline> {
    const course = await courseService.findCourseById(courseId);
    if (
      !course ||
      !(await accessService.isCourseOpenToLearner(database, user.id, course))
    ) {
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
    }
    // Enrolled only: a course that is free but never joined has no outline.
    const scope = await accessService.getAccessScope(
      database,
      user.id,
      course.id,
    );
    if (!scope) {
      throw new AppError(
        403,
        "COURSE_ACCESS_REQUIRED",
        "You do not have access to this course.",
      );
    }

    const [content, progress, quizList, previewsEveryCourse, practice] =
      await Promise.all([
        courseService.getCourseContent(course),
        learningProgressService.getProgress(
          { ...user, learnerView: true },
          course.id,
        ),
        quizzes.listAssignments(user.id, course.id),
        hasAcademyPermission(database, user.id, "course.preview"),
        coding.listCoursePractice(user, course.id),
      ]);
    const labsByLesson = Map.groupBy(
      practice.items.filter((item) => item.lessonId && !item.draft),
      (item) => item.lessonId!,
    );
    const percentByLesson = new Map(
      progress.lessons.map((row) => [row.lessonId, row.progressPercent]),
    );
    const quizByLesson = new Map(
      quizList.assignments.map((assignment) => [
        assignment.lessonId,
        assignment.id,
      ]),
    );
    const notedLessonIds = new Set(content.notedLessonIds);
    const lessonAccess = createLessonContentAccess({
      viewer: {
        id: user.id,
        roles: user.roles,
        learnerView: true,
        previewsEveryCourse,
      },
      course,
      pricingType: content.pricing?.pricing_type,
      accessType: content.accessRule?.access_type,
      accessScope: () => Promise.resolve(scope),
    });
    const firstLessonId = findFirstPublishedLessonId(
      content.sections,
      content.lessons,
    );

    // Numbered as the player numbers them: published lessons, section by
    // section.
    let number = 0;
    const sections = [];
    for (const section of [...content.sections].sort(
      (a, b) => a.position - b.position,
    )) {
      const lessons = [];
      for (const lesson of content.lessons
        .filter((row) => row.section_id === section.id && row.is_published)
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))) {
        number += 1;
        const locked =
          (await lessonAccess({
            is_preview: lesson.is_preview,
            isFirstLesson: lesson.id === firstLessonId,
            section_id: lesson.section_id,
          })) !== "open";
        lessons.push({
          id: lesson.id,
          title: lesson.title,
          slug: String(number),
          locked,
          lockReason: locked ? "not_in_access" : null,
          done: (percentByLesson.get(lesson.id) ?? 0) >= DONE_PERCENT,
          hasNotes: notedLessonIds.has(lesson.id),
          quizAssignmentId: locked
            ? null
            : (quizByLesson.get(lesson.id) ?? null),
          labs: locked
            ? []
            : (labsByLesson.get(lesson.id) ?? []).map((lab) => ({
                assignmentId: lab.assignmentId,
                title: lab.title,
                kind: lab.kind,
                done: lab.status === "done",
              })),
        });
      }
      if (lessons.length > 0) {
        sections.push({ id: section.id, title: section.title, lessons });
      }
    }

    return {
      course: { id: course.id, title: course.title, slug: course.slug },
      sections,
      // A challenge's labs have posts of their own on the website.
      ...(!(await isCourseOfChallenge(database, course.id)) && {
        // No settings row means allowed, as posting decides it.
        labPosts: {
          comments: content.settings?.allow_comments !== false,
          questions: content.settings?.allow_qa !== false,
        },
      }),
    };
  }

  async function getLabFiles(user: Learner, assignmentId: string) {
    return await coding.editorLabFiles(user, assignmentId);
  }

  return { listCourses, getOutline, getLabFiles };
}
