import type { DatabaseExecutor } from "@veolms/database";
import * as repo from "../shared/quiz.repository.ts";

/**
 * What uses a quiz, for its delete question: the lessons it is attached to
 * and the learners who sent an attempt. `null` when there is no such quiz,
 * or it is deleted.
 */
export async function quizUses(
  database: DatabaseExecutor,
  quizId: string,
): Promise<{ lessons: number; learnersAnswered: number } | null> {
  if (!(await repo.findQuiz(database, quizId))) return null;
  const [lessons, learnersAnswered] = await Promise.all([
    repo.countQuizLessons(database, quizId),
    repo.countQuizLearnersAnswered(database, quizId),
  ]);
  return { lessons, learnersAnswered };
}

/**
 * The learners who answered a question, for its delete question. `null`
 * when there is no such question, or it or its quiz is deleted.
 */
export async function questionUses(
  database: DatabaseExecutor,
  questionId: string,
): Promise<{ learnersAnswered: number } | null> {
  if (!(await repo.findLiveQuestion(database, questionId))) return null;
  return {
    learnersAnswered: await repo.countQuestionLearnersAnswered(
      database,
      questionId,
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
