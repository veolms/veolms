import type {
  NoteLinkProblem,
  NoteQuiz,
  NoteQuizCheckRequest,
  NoteQuizCheckResponse,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { httpError } from "../../../lib/errors.ts";
import * as repo from "../shared/quiz.repository.ts";
import { stableShuffle } from "../shared/stable-shuffle.ts";
import { noteQuestionVerdict } from "./note-quiz.verdict.ts";

export const MAX_NOTE_QUIZ_QUESTIONS = 5;

/** Why a quiz cannot sit in a note, or null when it can. */
export async function noteQuizProblem(
  db: DatabaseExecutor,
  quizId: string,
): Promise<NoteLinkProblem | null> {
  const quiz = await repo.findQuiz(db, quizId);
  if (!quiz) return "deleted";
  const version = await repo.findLatestVersion(db, quizId, true);
  if (quiz.status !== "published" || !version) return "unpublished";
  const assignments = await repo.listAssignmentRefsForQuizzes(db, [quizId]);
  if (assignments.length > 0) return "graded";
  const questions = await repo.listQuestions(db, version.id);
  if (questions.some((q) => q.question_type === "short_answer")) {
    return "short_answer";
  }
  if (questions.length > MAX_NOTE_QUIZ_QUESTIONS) return "too_many_questions";
  return null;
}

function throwForProblem(problem: NoteLinkProblem): never {
  if (problem === "graded") {
    throw httpError(
      409,
      "NOTE_QUIZ_GRADED",
      "This quiz is part of a lesson, so it cannot be used in a note.",
    );
  }
  throw httpError(404, "NOTE_QUIZ_NOT_FOUND", "This quiz is not available.");
}

function shuffleUnlessTrueFalse<T extends { id: string }>(
  questionType: string,
  items: T[],
  seed: string,
) {
  return questionType === "true_false" ? items : stableShuffle(items, seed);
}

/**
 * The quiz as a learner sees it in a note: never the answer key. Options
 * come in a shuffled order that stays the same for the same seed; true or
 * false keeps its order.
 */
export async function loadNoteQuiz(
  db: DatabaseExecutor,
  quizId: string,
  shuffleSeed: string,
): Promise<NoteQuiz> {
  const problem = await noteQuizProblem(db, quizId);
  if (problem) throwForProblem(problem);
  const quiz = await repo.findQuiz(db, quizId);
  const version = await repo.findLatestVersion(db, quizId, true);
  if (!quiz || !version) throwForProblem("deleted");
  const questions = await repo.listQuestions(db, version.id);
  const options = await repo.listAttemptOptions(
    db,
    questions.map((q) => q.id),
  );
  return {
    quizId: quiz.id,
    title: quiz.title,
    questions: questions.map((q) => ({
      id: q.id,
      type: q.question_type as NoteQuiz["questions"][number]["type"],
      prompt: q.prompt,
      options: shuffleUnlessTrueFalse(
        q.question_type,
        options.filter((o) => o.question_id === q.id),
        shuffleSeed,
      ).map((o) => ({ id: o.id, text: o.option_text })),
    })),
  };
}

/** Checks the options a learner picked for one question. Stores nothing. */
export async function checkNoteQuestion(
  db: DatabaseExecutor,
  quizId: string,
  req: NoteQuizCheckRequest,
): Promise<NoteQuizCheckResponse> {
  const problem = await noteQuizProblem(db, quizId);
  if (problem) throwForProblem(problem);
  const version = await repo.findLatestVersion(db, quizId, true);
  if (!version) throwForProblem("unpublished");
  const questions = await repo.listQuestions(db, version.id);
  const question = questions.find((q) => q.id === req.questionId);
  if (!question) {
    throw httpError(
      409,
      "NOTE_QUIZ_CHANGED",
      "This quiz was changed. Reload the note.",
    );
  }
  const options = await repo.listOptions(db, [question.id]);
  const known = new Set(options.map((o) => o.id));
  if (req.optionIds.some((id) => !known.has(id))) {
    throw httpError(
      400,
      "NOTE_QUIZ_INVALID_ANSWER",
      "An option is not part of this question.",
    );
  }
  return noteQuestionVerdict({
    questionType: question.question_type,
    explanation: question.explanation,
    options: options.map((o) => ({
      id: o.id,
      isCorrect: o.is_correct,
      feedback: o.feedback,
      position: o.position,
    })),
    pickedIds: req.optionIds,
  });
}
