import type { Database } from "@veolms/database";
import type { Transaction } from "kysely";
import { createOutboxService } from "../../../events/outbox.service.ts";
import * as repo from "../shared/quiz.repository.ts";
import type { AssignmentRow } from "../shared/quiz.presenters.ts";
import type { FindAttemptCourse } from "./attempt.closing.ts";
import { passMarkOf } from "./attempt.pass-mark.ts";

type AttemptRow = NonNullable<Awaited<ReturnType<typeof repo.findAttempt>>>;

/** An attempt's score from its answers' points, and whether it passes. */
export function totalsFor(
  questionPoints: readonly number[],
  awarded: readonly number[],
  passPercentage: number,
) {
  const maxScore = questionPoints.reduce((sum, points) => sum + points, 0);
  const score = awarded.reduce((sum, points) => sum + points, 0);
  const percentage = maxScore === 0 ? 0 : (score / maxScore) * 100;
  return { score, maxScore, percentage, passed: percentage >= passPercentage };
}

/**
 * A passed quiz finishes its quiz lesson on the server, so a pass that
 * arrives after the learner left (late AI grading, a re-score) still counts
 * and the page need not report it. Only on a live link: a removed quiz
 * tells the learner nothing. The course is told once per learner and lesson.
 */
export async function finishLessonOnPass(
  trx: Transaction<Database>,
  input: {
    userId: string;
    assignment: Pick<AssignmentRow, "course_id" | "lesson_id">;
    linkLive: boolean;
    passed: boolean;
    now: Date;
  },
) {
  if (!input.passed || !input.linkLive) return;
  const { userId, assignment, now } = input;
  const newly = await repo.finishQuizLesson(trx, {
    userId,
    courseId: assignment.course_id,
    lessonId: assignment.lesson_id,
    now,
  });
  if (!newly) return;
  await createOutboxService().publish(trx, {
    type: "learning.lesson_completed",
    version: 1,
    dedupeKey: `learning.lesson_completed:${userId}:${assignment.lesson_id}`,
    occurredAt: now,
    payload: {
      userId,
      courseId: assignment.course_id,
      lessonId: assignment.lesson_id,
    },
  });
}

/**
 * The learner's result notice: "passed", or "failed with no attempts
 * left". Sent once an attempt's score is final, inside the transaction
 * that records it.
 */
export async function publishOutcome(
  trx: Transaction<Database>,
  input: {
    attempt: Pick<AttemptRow, "id" | "user_id" | "attempt_number">;
    assignment: AssignmentRow;
    /** Decided under the link lock taken before the attempt lock. */
    linkLive: boolean;
    findCourse?: FindAttemptCourse;
    now: Date;
    score: number;
    maxScore: number;
    percentage: number;
    passed: boolean;
  },
) {
  const { attempt, assignment, now, score, maxScore, percentage, passed } =
    input;
  // A removed link tells the learner nothing: the score is kept, quietly.
  if (!input.linkLive) return;
  const course = await input.findCourse?.(assignment.course_id);
  // The quiz is only named in the notice, and no course means no notice.
  const quiz = course ? await repo.findQuiz(trx, assignment.quiz_id) : null;
  if (!course || !quiz) return;
  const outbox = createOutboxService();
  const deepLink = `/learn/${course.slug}?lessonId=${assignment.lesson_id}&view=quiz`;
  if (passed) {
    await outbox.publish(trx, {
      type: "quiz.attempt.passed",
      version: 1,
      dedupeKey: `quiz:passed:${attempt.id}`,
      occurredAt: now,
      payload: {
        recipientUserId: attempt.user_id,
        courseId: course.id,
        courseTitle: course.title,
        courseSlug: course.slug,
        quizId: quiz.id,
        quizTitle: quiz.title,
        score,
        maxScore,
        scorePercentage: percentage,
        deepLink,
      },
    });
  } else if (attempt.attempt_number >= assignment.max_attempts) {
    await outbox.publish(trx, {
      type: "quiz.attempt.failed_final",
      version: 1,
      dedupeKey: `quiz:failed_final:${attempt.id}`,
      occurredAt: now,
      payload: {
        recipientUserId: attempt.user_id,
        courseId: course.id,
        courseTitle: course.title,
        courseSlug: course.slug,
        quizId: quiz.id,
        quizTitle: quiz.title,
        maxAttempts: assignment.max_attempts,
        scorePercentage: percentage,
        deepLink,
      },
    });
  }
}

/**
 * Records the scores of an attempt's written answers and closes it:
 * totals, pass, status `graded`, and the result notice when `notify`.
 *
 * Normally the attempt is `submitted` (being checked); a concurrent finish
 * that got there first leaves it `graded`, and this returns null. A
 * re-score of an old attempt (`rescore`) works on a `graded` one. Pass or
 * not is always the total against the pass mark, so a re-score that lowers
 * the total below it takes the pass away. `afterClose` runs in the same
 * transaction with the attempt as it was and as it is now, so what it
 * changes is saved with the new scores or not at all.
 */
export async function finishAttempt(
  trx: Transaction<Database>,
  input: {
    attemptId: string;
    grades: readonly repo.AnswerGradeRow[];
    now: Date;
    notify: boolean;
    rescore?: boolean;
    findCourse?: FindAttemptCourse;
    afterClose?: AfterClose;
  },
) {
  const lockedRow = await repo.lockAttemptForUpdate(trx, input.attemptId);
  if (!lockedRow) return null;
  const locked = lockedRow.attempt;
  if (locked.status !== (input.rescore ? "graded" : "submitted")) return null;
  const assignment = await repo.findAssignment(trx, locked.assignment_id);
  if (!assignment) return null;
  await repo.writeAnswerGrades(trx, locked.id, input.grades, input.now);
  const questions = await repo.listGradingQuestions(
    trx,
    locked.quiz_version_id,
    { prompt: false, explanation: false },
  );
  const answers = await repo.listAnswers(trx, locked.id);
  // Every answer must have its score now; one still waiting means the
  // caller missed it, and the attempt stays being checked.
  if (answers.some((answer) => answer.points_awarded === null))
    throw new Error("QUIZ_ANSWER_NOT_SCORED");
  // A re-score keeps the mark the try was graded by; a new try has none yet.
  const passMark = passMarkOf(locked, assignment);
  const totals = totalsFor(
    questions.map((question) => Number(question.points)),
    answers
      .filter((answer) =>
        questions.some((question) => question.id === answer.question_id),
      )
      .map((answer) => Number(answer.points_awarded)),
    passMark,
  );
  const { passed } = totals;
  const closed = await repo.updateAttempt(trx, locked.id, {
    status: "graded",
    score_obtained: totals.score,
    max_score: totals.maxScore,
    score_percentage: totals.percentage,
    is_passed: passed,
    pass_percentage: passMark,
    grading_next_at: null,
    grading_lease_until: null,
    grading_since: null,
  });
  if (input.notify)
    await publishOutcome(trx, {
      attempt: locked,
      assignment,
      linkLive: lockedRow.linkLive,
      findCourse: input.findCourse,
      now: input.now,
      score: totals.score,
      maxScore: totals.maxScore,
      percentage: totals.percentage,
      passed,
    });
  await finishLessonOnPass(trx, {
    userId: locked.user_id,
    assignment,
    linkLive: lockedRow.linkLive,
    passed,
    now: input.now,
  });
  await input.afterClose?.(trx, { before: locked, after: closed, assignment });
  return closed;
}

/** Work that must be saved together with an attempt's new scores. */
export type AfterClose = (
  trx: Transaction<Database>,
  change: {
    before: AttemptRow;
    after: Awaited<ReturnType<typeof repo.updateAttempt>>;
    assignment: AssignmentRow;
  },
) => Promise<void>;
