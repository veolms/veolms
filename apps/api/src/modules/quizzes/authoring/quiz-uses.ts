import type { Permission } from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";
import { getAcademyId } from "../../auth/index.ts";
import * as repo from "../shared/quiz.repository.ts";
import { reachesEveryQuiz, type QuizActor } from "../shared/quiz.types.ts";

/**
 * Whether the actor may ask what uses the quiz from this course: the quiz
 * is the academy's, the actor wrote it or holds `permission` for every
 * quiz (the rule its own routes use), and the course uses it (attached to
 * one of its lessons, or shown in one of its notes). No says nothing about
 * why, so a quiz that exists is not told apart from one that doesn't.
 */
async function mayCount(
  database: Kysely<Database>,
  actor: QuizActor,
  courseId: string,
  quizId: string,
  permission: Permission,
): Promise<boolean> {
  const quiz = await repo.findQuiz(database, quizId);
  if (!quiz || quiz.academy_id !== (await getAcademyId(database))) return false;
  if (
    quiz.creator_id !== actor.id &&
    !(await reachesEveryQuiz(database, actor, permission))
  )
    return false;
  return await repo.isQuizInCourse(database, quizId, courseId);
}

/**
 * What uses a quiz, for its delete question: the lessons it is attached to
 * and the learners who sent an attempt, in every course (deleting it takes
 * it out of all of them). `null` when there is no such quiz, it is deleted,
 * the actor may not delete it, or this course does not use it.
 */
export async function quizUses(
  database: Kysely<Database>,
  actor: QuizActor,
  courseId: string,
  quizId: string,
): Promise<{ lessons: number; learnersAnswered: number } | null> {
  if (!(await mayCount(database, actor, courseId, quizId, "quiz.delete")))
    return null;
  const [lessons, learnersAnswered] = await Promise.all([
    repo.countQuizLessons(database, quizId),
    repo.countQuizLearnersAnswered(database, quizId, actor.id),
  ]);
  return { lessons, learnersAnswered };
}

/**
 * The learners who answered a question, for its delete question. `null`
 * when there is no such question, it or its quiz is deleted, or the quiz
 * fails `quizUses`'s rule (with `quiz.questions.manage`).
 */
export async function questionUses(
  database: Kysely<Database>,
  actor: QuizActor,
  courseId: string,
  questionId: string,
): Promise<{ learnersAnswered: number } | null> {
  const question = await repo.findLiveQuestion(database, questionId);
  if (
    !question ||
    !(await mayCount(
      database,
      actor,
      courseId,
      question.quiz_id,
      "quiz.questions.manage",
    ))
  )
    return null;
  return {
    learnersAnswered: await repo.countQuestionLearnersAnswered(
      database,
      questionId,
      actor.id,
    ),
  };
}

/** Quizzes, not deleted, attached to any of these lessons. */
export function countLessonQuizzes(
  database: DatabaseExecutor,
  lessonIds: readonly string[],
): Promise<number> {
  return repo.countLessonQuizzes(database, lessonIds);
}
