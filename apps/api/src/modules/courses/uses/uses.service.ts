import type { ThingUses, ThingUsesKind } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { AppError } from "../../../lib/errors.ts";
import {
  countLessonLabs,
  labUses,
} from "../../coding-practice/authoring/lab-uses.ts";
import { countLearnersStarted } from "../../learning-progress/index.ts";
import {
  countLessonQuizzes,
  questionUses,
  quizUses,
} from "../../quizzes/index.ts";
import { getCourseAndVerifyOwner } from "../shared/courses.utils.ts";
import * as repo from "./uses.repository.ts";

const NO_USES: ThingUses = {
  notes: 0,
  lessons: 0,
  lessonsInside: 0,
  quizzes: 0,
  labs: 0,
  resources: 0,
  learnersAnswered: 0,
  learnersWithWork: 0,
  learnersStarted: 0,
};

/** The 404 for a thing the course does not have, as its own routes say it. */
const NOT_FOUND: Record<ThingUsesKind, [code: string, message: string]> = {
  quiz: ["QUIZ_NOT_FOUND", "Quiz not found."],
  lab: ["CODING_EXERCISE_NOT_FOUND", "Exercise not found."],
  section: ["SECTION_NOT_FOUND", "Section not found."],
  lesson: ["LESSON_NOT_FOUND", "Lesson not found."],
  question: ["QUESTION_NOT_FOUND", "Question not found."],
};

/**
 * What uses a thing of a course, asked by its delete question: the notes
 * and lessons that show it, what goes with it, and the learners who used
 * it. Only rows that are not deleted count.
 */
export function createThingUsesService({
  database,
}: {
  database: Kysely<Database>;
}) {
  async function count(
    kind: ThingUsesKind,
    courseId: string,
    id: string,
    actor: { id: string; roles: readonly string[] },
  ): Promise<ThingUses | null> {
    switch (kind) {
      case "quiz": {
        // Asked only for a quiz this course uses, by someone who may
        // delete it. A quiz belongs to the academy, not to one course:
        // deleting it takes it out of every course, so every course's
        // uses count.
        const found = await quizUses(database, actor, courseId, id);
        if (!found) return null;
        return {
          ...NO_USES,
          ...found,
          notes: await repo.countNotesShowingQuiz(database, id),
        };
      }
      case "question": {
        const found = await questionUses(database, actor, courseId, id);
        return found && { ...NO_USES, ...found };
      }
      case "lab": {
        const found = await labUses(database, courseId, id);
        if (!found) return null;
        return {
          ...NO_USES,
          lessons: found.lessons,
          learnersWithWork: found.learnersWithWork,
          notes: await repo.countNotesShowingLabs(
            database,
            found.assignmentIds,
          ),
        };
      }
      case "section": {
        if (!(await repo.findLiveSection(database, courseId, id))) return null;
        const lessonIds = await repo.listLiveLessonIds(database, id);
        const [quizzes, labs, resources] = await Promise.all([
          countLessonQuizzes(database, lessonIds),
          countLessonLabs(database, lessonIds),
          repo.countLiveResources(database, lessonIds),
        ]);
        return {
          ...NO_USES,
          lessonsInside: lessonIds.length,
          quizzes,
          labs,
          resources,
        };
      }
      case "lesson": {
        if (!(await repo.findLiveLesson(database, courseId, id))) return null;
        const lessonIds = [id];
        const [notes, quizzes, labs, resources, learnersStarted] =
          await Promise.all([
            repo.countLiveNotes(database, lessonIds),
            countLessonQuizzes(database, lessonIds),
            countLessonLabs(database, lessonIds),
            repo.countLiveResources(database, lessonIds),
            countLearnersStarted(database, id),
          ]);
        return {
          ...NO_USES,
          notes,
          quizzes,
          labs,
          resources,
          learnersStarted,
        };
      }
    }
  }

  /**
   * Staff of the course only (403 otherwise); 404 for a course, or a
   * thing, it does not have. A quiz or question the asker may not delete
   * answers 404 too, so asking tells nothing about it.
   */
  async function getThingUses(
    courseId: string,
    kind: ThingUsesKind,
    id: string,
    userId: string,
    userRoles?: readonly string[],
  ): Promise<ThingUses> {
    await getCourseAndVerifyOwner(
      database,
      courseId,
      userId,
      userRoles,
      "course.curriculum.update",
    );
    const uses = await count(kind, courseId, id, {
      id: userId,
      roles: userRoles ?? [],
    });
    if (!uses) throw new AppError(404, ...NOT_FOUND[kind]);
    return uses;
  }

  return { getThingUses };
}

export type ThingUsesService = ReturnType<typeof createThingUsesService>;
