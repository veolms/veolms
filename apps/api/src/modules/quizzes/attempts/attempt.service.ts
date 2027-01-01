import crypto from "node:crypto";
import type {
  BulkQuizAnswersRequest,
  HandInQuizCopyRequest,
  QuizResponseValue,
} from "@veolms/contracts";
import {
  answerLimitStatus,
  hasUnsafeQuizAnswerContent,
  LEGACY_ANSWER_LIMITS,
  UNSAFE_QUIZ_ANSWER_MESSAGE,
} from "@veolms/contracts";
import { cacheTags, createCache } from "@veolms/api-core";
import { AppError } from "../../../lib/errors.ts";
import { scopeOpensSection } from "../../access/index.ts";
import { createAiService } from "../../ai/index.ts";
import { createLearningSignalService } from "../../notifications/learning-signal.service.ts";
import { createWrittenGradingService } from "../grading/written-grading.service.ts";
import * as repo from "../shared/quiz.repository.ts";
import * as pricingRepo from "../shared/quiz-pricing.repository.ts";
import { resolveQuizCharge } from "../../commerce/pricing/quiz-pricing.amount.ts";
import type { AssignmentRow } from "../shared/quiz.presenters.ts";
import { isAdmin, type QuizServiceOptions } from "../shared/quiz.types.ts";
import { actsAsCourseCreator } from "../../authorization/course-creator.ts";
import { cleanQuizTextAnswer } from "../shared/quiz.text.ts";
import { stableShuffle } from "../shared/stable-shuffle.ts";
import { shownAnswerLimits } from "../shared/quiz.answer-limits.ts";
import {
  ANSWER_SAVE_GRACE_MS,
  attemptDeadline,
  createAttemptCloser,
  gradeLockedAttempt,
  isPastDeadline,
  type GradedAttempt,
} from "./attempt.closing.ts";
import { loadLastTry, previousAttemptOf } from "./attempt.last-try.ts";
import { passMarkOf } from "./attempt.pass-mark.ts";
import { presentAttemptResult, resultScope } from "./attempt.result.ts";
import { answerIssues } from "./attempt.rules.ts";

/** How long a submit waits for the AI before the worker takes over. */
const INLINE_SCORING_MS = 20_000;
/**
 * The submit holds the attempt this long while it scores it, so the worker
 * leaves it alone. Longer than the AI wait, to cover saving the scores;
 * if the request dies, the worker takes over once it runs out.
 */
const INLINE_HOLD_MS = INLINE_SCORING_MS + 60_000;
/** AI is off or has no key: the old rule scores the answers at once. */
const NO_AI = new Set(["AI_DISABLED", "AI_NOT_CONFIGURED"]);

/**
 * Ids of the published free courses (every learner's quizzes include
 * theirs). The same for everyone; any course change clears it (`catalog`).
 */
const publishedFreeCourseIds = createCache<string[]>({
  name: "quizzes.published-free-course-ids",
  ttlMs: 5 * 60_000,
  maxBytes: 1024 * 1024,
});

type AttemptRow = NonNullable<Awaited<ReturnType<typeof repo.findAttempt>>>;

/**
 * How many of a learner's most recent attempts their history returns. The
 * page lists the latest few and totals the rest; this only keeps one very
 * long history from being read in full on every visit.
 */
const ATTEMPT_HISTORY_LIMIT = 500;

function toIso(value: Date | null | undefined) {
  return value?.toISOString() ?? null;
}

function isUniqueViolation(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

/** Size past which a rate-limit map is swept for stale entries. */
const RATE_LIMIT_STORE_SWEEP_SIZE = 2_000;
const startAttemptTimestamps = new Map<string, number[]>();
const answerSaveTimestamps = new Map<string, number[]>();

function checkRateLimit(
  store: Map<string, number[]>,
  key: string,
  limit: number,
  windowMs: number,
  errorMessage: string,
) {
  const now = Date.now();
  // Keys were only ever added: one entry per learner and quiz, for as long
  // as the process ran. Once the map is large, entries with nothing left
  // inside the window are dropped.
  if (store.size > RATE_LIMIT_STORE_SWEEP_SIZE) {
    for (const [storedKey, storedTimestamps] of store) {
      if (storedTimestamps.every((t) => now - t >= windowMs)) {
        store.delete(storedKey);
      }
    }
  }
  const timestamps = (store.get(key) ?? []).filter((t) => now - t < windowMs);
  if (timestamps.length >= limit) {
    throw new AppError(429, "RATE_LIMIT_EXCEEDED", errorMessage);
  }
  timestamps.push(now);
  store.set(key, timestamps);
}

export function createAttemptService(options: QuizServiceOptions) {
  const { database, accessService, courseService } = options;
  const learningSignal =
    options.learningSignal ?? createLearningSignalService({ database });
  const findCourse = (courseId: string) =>
    courseService.findCourseById(courseId);
  const grading = createWrittenGradingService({
    database,
    ai: createAiService({ database, authService: options.authService }),
    findCourse,
  });
  const closer = createAttemptCloser({
    database,
    findCourse,
    aiScoring: grading.available,
  });

  /**
   * Scores the written answers of an attempt just closed as "being
   * checked", while the learner waits. If the AI is slow or fails, the
   * attempt stays being checked and the background worker scores it.
   */
  async function scoreNow(attemptId: string) {
    const now = new Date();
    const held = await repo.holdAttemptForScoring(database, attemptId, {
      now,
      until: new Date(now.getTime() + INLINE_HOLD_MS),
    });
    // Already scored, or the worker holds it: it is the worker's to score.
    if (!held) return;
    try {
      await grading.scoreAttempt(attemptId, {
        signal: AbortSignal.timeout(INLINE_SCORING_MS),
        notify: true,
      });
    } catch (error) {
      if (error instanceof AppError && NO_AI.has(error.code))
        await grading.fallbackToRule(attemptId);
      // Anything else: let go of it, for the worker.
      else await repo.releaseAttemptHold(database, attemptId);
    }
  }

  async function getAssignment(assignmentId: string) {
    const assignment = await repo.findAssignment(database, assignmentId);
    if (!assignment)
      throw new AppError(
        404,
        "ASSIGNMENT_NOT_FOUND",
        "Quiz assignment not found.",
      );
    // Raw findAssignment stays for the grading of attempts already submitted.
    if (assignment.deleted_at)
      throw new AppError(410, "QUIZ_REMOVED", "This quiz was removed.");
    return assignment;
  }

  /**
   * The course and lesson an assignment sits in. Every rule below is decided
   * from these two rows, so they are read once per request and passed along.
   */
  async function loadPlacement(assignment: AssignmentRow) {
    const [course, lesson] = await Promise.all([
      courseService.findCourseById(assignment.course_id),
      courseService.findLessonById(assignment.course_id, assignment.lesson_id),
    ]);
    return { course, lesson };
  }
  type Placement = Awaited<ReturnType<typeof loadPlacement>>;

  /** Admins and the course's own creator may try a quiz without the checks. */
  function isCourseManager(
    placement: Placement,
    userId: string,
    roles: readonly string[],
  ) {
    return (
      isAdmin({ id: userId, roles }) ||
      Boolean(
        placement.course &&
        actsAsCourseCreator(placement.course, { id: userId, roles }),
      )
    );
  }

  /**
   * A quiz can be started only once its lesson and course are published.
   * Enrolled students could otherwise open a quiz the instructor was still
   * preparing — and, with feedback on, read its answers before release.
   * The course owner and admins may try it out beforehand. Reported as
   * "not found" so an unreleased quiz is not revealed.
   *
   * An archived course's quizzes stay open to a learner who holds access to
   * the course, and to no other learner.
   */
  async function assertAssignmentReleased(
    placement: Placement,
    userId: string,
    roles: readonly string[],
    quizId: string,
  ) {
    if (isCourseManager(placement, userId, roles)) return;
    const { course, lesson } = placement;
    if (
      !course ||
      course.deleted_at ||
      !lesson?.is_published ||
      // A quiz in draft, or in a course whose quizzes are in draft.
      (await repo.findQuizStatus(database, quizId)) !== "published" ||
      (await repo.listCoursesWithQuizzesInDraft(database, [course.id])).has(
        course.id,
      ) ||
      !(await accessService.isCourseOpenToLearner(database, userId, course))
    )
      throw new AppError(
        404,
        "ASSIGNMENT_NOT_FOUND",
        "Quiz assignment not found.",
      );
  }

  /**
   * Course access and, for paid quizzes, the quiz pass. A quiz on a
   * free-preview lesson needs neither. Part of a course opens only the
   * quizzes of its sections, as it opens only their lessons. A paid course
   * quiz needs the student's quiz pass for the course; one purchase unlocks
   * every quiz in it. Course owners and admins skip both checks.
   */
  async function assertAssignmentAccess(
    assignment: AssignmentRow,
    placement: Placement,
    userId: string,
    roles: readonly string[],
    accessMessage: string,
  ) {
    if (placement.lesson?.is_preview) return;
    if (isCourseManager(placement, userId, roles)) return;
    if (!(await repo.isPublishedFreeCourse(database, assignment.course_id))) {
      const scope = await accessService.getAccessScope(
        database,
        userId,
        assignment.course_id,
      );
      if (!scope)
        throw new AppError(403, "COURSE_ACCESS_REQUIRED", accessMessage);
      if (!scopeOpensSection(scope, placement.lesson?.section_id))
        throw new AppError(
          403,
          "LESSON_ACCESS_DENIED",
          "This quiz is not part of your access to the course.",
        );
    }
    const charge = resolveQuizCharge(
      await pricingRepo.findPricing(database, assignment.course_id),
    );
    if (!charge.isPaid) return;
    const grant = await pricingRepo.findActiveGrant(database, {
      userId,
      courseId: assignment.course_id,
      now: new Date(),
    });
    if (!grant)
      throw new AppError(
        403,
        "QUIZ_ENROLLMENT_REQUIRED",
        "Purchase the quiz pass for this course to start an attempt.",
      );
  }

  /**
   * The attempt as its learner works on it. Only what the page shows is
   * read: no answer key, no explanations, and not the authored position
   * that shuffling is meant to hide.
   */
  async function buildAttempt(
    attempt: Pick<
      AttemptRow,
      | "id"
      | "attempt_number"
      | "status"
      | "expires_at"
      | "quiz_version_id"
      | "prefilled_from_attempt_id"
    > & { pass_percentage?: AttemptRow["pass_percentage"] },
    assignment: AssignmentRow,
  ) {
    const questions = await repo.listAttemptQuestions(
      database,
      attempt.quiz_version_id,
    );
    const [options, answers] = await Promise.all([
      repo.listAttemptOptions(
        database,
        questions
          .filter((question) => question.question_type !== "short_answer")
          .map((question) => question.id),
      ),
      repo.listAnswerResponses(database, attempt.id),
    ]);
    // A try filled from an earlier one (a try from before this was not).
    const source = attempt.prefilled_from_attempt_id
      ? await repo.findAttempt(database, attempt.prefilled_from_attempt_id)
      : undefined;
    const last = source
      ? await loadLastTry(database, {
          versionId: attempt.quiz_version_id,
          source,
        })
      : null;
    const presentedQuestions = assignment.shuffle_questions
      ? stableShuffle(questions, attempt.id)
      : questions;
    // Asked only when there is a written answer for the AI to score.
    const writtenScoredByAi = questions.some(
      (question) => question.question_type === "short_answer",
    )
      ? await grading.available()
      : false;
    return {
      id: attempt.id,
      attemptNumber: attempt.attempt_number,
      status: attempt.status,
      // The due date can end an attempt before its own time limit does.
      expiresAt: toIso(attemptDeadline(attempt, assignment)),
      // The countdown is measured against this, not the device clock.
      serverNow: new Date().toISOString(),
      writtenScoredByAi,
      passPercentage: passMarkOf(attempt, assignment),
      lastTry:
        source && last
          ? {
              attemptNumber: source.attempt_number,
              answers: last.answers,
              // With feedback off nothing is marked, not even as none wrong.
              wrongQuestionIds: resultScope(source, assignment).includeFeedback
                ? last.wrongQuestionIds
                : null,
            }
          : null,
      questions: presentedQuestions.map((question) => {
        const questionOptions = options.filter(
          (option) => option.question_id === question.id,
        );
        return {
          id: question.id,
          questionType: question.question_type,
          prompt: question.prompt,
          points: Number(question.points),
          importance: question.importance ?? null,
          category: question.category,
          // Only a written answer has limits; null for one saved before
          // limits existed, which keeps the legacy rule.
          answerLimits: shownAnswerLimits(
            question.question_type,
            question.answer_limits,
          ),
          // A short answer's accepted texts are its key: never listed.
          // True/false keeps its order: "False / True" reads oddly.
          options: (assignment.shuffle_options &&
          question.question_type !== "true_false"
            ? stableShuffle(questionOptions, attempt.id)
            : questionOptions
          ).map((option) => ({
            id: option.id,
            text: option.option_text,
          })),
        };
      }),
      answers: Object.fromEntries(
        answers.map((answer) => [
          answer.question_id,
          answer.response_value as QuizResponseValue,
        ]),
      ),
    };
  }

  /** The quiz, for a learner who may take it now. */
  async function admit(
    userId: string,
    assignmentId: string,
    roles: readonly string[],
  ) {
    const assignment = await getAssignment(assignmentId);
    const placement = await loadPlacement(assignment);
    try {
      await assertAssignmentReleased(
        placement,
        userId,
        roles,
        assignment.quiz_id,
      );
    } catch (error) {
      // The quiz may have been deleted after the link was read live: that is
      // "removed" (410), not "not found".
      if (
        error instanceof AppError &&
        error.statusCode === 404 &&
        (await repo.findAssignment(database, assignmentId))?.deleted_at
      )
        throw new AppError(410, "QUIZ_REMOVED", "This quiz was removed.");
      throw error;
    }
    await assertAssignmentAccess(
      assignment,
      placement,
      userId,
      roles,
      "You need active course access to take this Quiz.",
    );
    return assignment;
  }

  /** A published version: the assigned one, or an earlier one of this quiz. */
  async function requireVersion(assignment: AssignmentRow, versionId: string) {
    const version = await repo.findVersion(database, versionId);
    if (
      !version?.published_at ||
      (versionId !== assignment.quiz_version_id &&
        version.quiz_id !== assignment.quiz_id)
    )
      throw new AppError(
        409,
        "QUIZ_VERSION_NOT_PUBLISHED",
        "The assigned Quiz version is not published.",
      );
    return version;
  }

  /** The try still open for answers; one whose time ran out is closed. */
  async function findOpenAttempt(userId: string, assignment: AssignmentRow) {
    const existing = await repo.findActiveAttempt(
      database,
      assignment.id,
      userId,
    );
    if (existing) {
      const now = new Date();
      // An attempt keeps the version it was started on, even when the
      // assignment has moved on: the learner finishes what they began.
      if (
        !isPastDeadline(
          attemptDeadline(existing, assignment),
          now,
          ANSWER_SAVE_GRACE_MS,
        )
      )
        return existing;
      // Time ran out on the previous attempt: grade what was saved before
      // a new attempt is opened.
      await closer.closeIfOverdue(existing.id, now, ANSWER_SAVE_GRACE_MS);
    }
    // The last attempt's written answers are still with the AI: its result
    // (and whether a new attempt is needed at all) is not known yet.
    if (await repo.findAttemptBeingChecked(database, assignment.id, userId))
      throw new AppError(
        409,
        "QUIZ_ATTEMPT_BEING_CHECKED",
        "Your last attempt is still being checked.",
      );
    return undefined;
  }

  /** The learner's next try as it is stored, if they may still have one. */
  async function nextAttempt(
    userId: string,
    assignment: AssignmentRow,
    versionId: string,
    id: string,
  ) {
    const now = new Date();
    if (assignment.available_from && assignment.available_from > now)
      throw new AppError(
        403,
        "QUIZ_NOT_AVAILABLE",
        "This Quiz is not available yet.",
      );
    if (assignment.available_until && assignment.available_until < now)
      throw new AppError(
        403,
        "QUIZ_NOT_AVAILABLE",
        "This Quiz is no longer available.",
      );
    const max = await repo.maxAttemptNumber(database, assignment.id, userId);
    const attemptNumber = Number(max?.max ?? 0) + 1;
    if (attemptNumber > assignment.max_attempts)
      throw new AppError(
        409,
        "MAX_ATTEMPTS_REACHED",
        "You have used all allowed Quiz attempts.",
      );
    return {
      id,
      assignment_id: assignment.id,
      quiz_version_id: versionId,
      user_id: userId,
      attempt_number: attemptNumber,
      status: "in_progress" as const,
      started_at: now,
      expires_at: assignment.time_limit_seconds
        ? new Date(now.getTime() + assignment.time_limit_seconds * 1000)
        : null,
      submitted_at: null,
      score_obtained: null,
      max_score: null,
      score_percentage: null,
      is_passed: null,
      created_at: now,
      updated_at: now,
    };
  }

  async function start(
    userId: string,
    assignmentId: string,
    roles: readonly string[] = [],
  ) {
    const assignment = await admit(userId, assignmentId, roles);
    const version = await requireVersion(
      assignment,
      assignment.quiz_version_id,
    );
    const attempt =
      (await findOpenAttempt(userId, assignment)) ??
      (await openAttempt(userId, assignment, version.id, crypto.randomUUID()));
    return buildAttempt(attempt, assignment);
  }

  /** Stores the learner's next try, with their last answers filled in. */
  async function openAttempt(
    userId: string,
    assignment: AssignmentRow,
    versionId: string,
    id: string,
  ): Promise<AttemptRow> {
    const assignmentId = assignment.id;
    checkRateLimit(
      startAttemptTimestamps,
      `${userId}:${assignmentId}`,
      5,
      60_000,
      "Too many attempt start requests. Please wait a moment.",
    );
    const next = await nextAttempt(userId, assignment, versionId, id);
    const now = next.created_at;
    try {
      // Locked live while the attempt is added: a removal waits for it, so no
      // open attempt can appear after the removal has closed the open ones.
      return await database.transaction().execute(async (trx) => {
        if (!(await repo.lockLiveAssignment(trx, assignmentId)))
          throw new AppError(410, "QUIZ_REMOVED", "This quiz was removed.");
        const source = await repo.findLastScoredAttempt(
          trx,
          assignmentId,
          userId,
        );
        const created = await repo.insertAttempt(trx, {
          ...next,
          prefilled_from_attempt_id: source?.id ?? null,
        });
        if (source) {
          // Saved answers only: graded when the try is submitted, as any are.
          const { answers } = await loadLastTry(trx, {
            versionId,
            source,
          });
          await repo.upsertAnswers(
            trx,
            Object.entries(answers).map(([questionId, responseValue]) => ({
              id: crypto.randomUUID(),
              attempt_id: created.id,
              question_id: questionId,
              response_value: responseValue,
              is_correct: null,
              points_awarded: null,
              time_spent_seconds: null,
              created_at: now,
              updated_at: now,
            })),
          );
        }
        return created;
      });
    } catch (error) {
      // The partial unique index is the final concurrency guard. If another
      // request won the race to create the active attempt, resume that one.
      if (!isUniqueViolation(error)) throw error;
      const concurrent = await repo.findActiveAttempt(
        database,
        assignmentId,
        userId,
      );
      if (concurrent) return concurrent;
      throw error;
    }
  }

  /**
   * The quiz to take without internet: the open try, or the one a start now
   * would give. That one is not stored: a learner who only downloaded the
   * course has used up nothing.
   */
  async function copy(
    userId: string,
    assignmentId: string,
    roles: readonly string[] = [],
  ) {
    const assignment = await admit(userId, assignmentId, roles);
    const version = await requireVersion(
      assignment,
      assignment.quiz_version_id,
    );
    const about = {
      assignmentId,
      timeLimitSeconds: assignment.time_limit_seconds,
    };
    if (assignment.time_limit_seconds)
      return { ...about, quizVersionId: version.id, attempt: null };
    const open = await findOpenAttempt(userId, assignment);
    if (open)
      return {
        ...about,
        quizVersionId: open.quiz_version_id,
        attempt: await buildAttempt(open, assignment),
      };
    const next = await nextAttempt(
      userId,
      assignment,
      version.id,
      crypto.randomUUID(),
    );
    const source = await repo.findLastScoredAttempt(
      database,
      assignmentId,
      userId,
    );
    const attempt = await buildAttempt(
      { ...next, prefilled_from_attempt_id: source?.id ?? null },
      assignment,
    );
    return {
      ...about,
      quizVersionId: version.id,
      attempt: { ...attempt, answers: attempt.lastTry?.answers ?? {} },
    };
  }

  /**
   * Hands in a copy: opens its try, saves the answers and submits, each only
   * if it is not done yet. Sent again after a lost answer it is the same try.
   */
  async function handInCopy(
    userId: string,
    assignmentId: string,
    payload: HandInQuizCopyRequest,
    roles: readonly string[] = [],
  ) {
    const { attemptId } = payload;
    const known = await repo.findAttempt(database, attemptId);
    if (
      known &&
      (known.user_id !== userId || known.assignment_id !== assignmentId)
    )
      throw new AppError(404, "ATTEMPT_NOT_FOUND", "Quiz attempt not found.");
    if (known && known.status !== "in_progress")
      return result(userId, attemptId);
    if (!known) {
      const assignment = await admit(userId, assignmentId, roles);
      if (assignment.time_limit_seconds)
        throw new AppError(
          409,
          "QUIZ_NEEDS_INTERNET",
          "This quiz has a time limit now, so it needs the internet.",
        );
      // The questions the learner was given, also when the quiz has moved on.
      const version = await requireVersion(assignment, payload.quizVersionId);
      const open =
        (await findOpenAttempt(userId, assignment)) ??
        (await openAttempt(userId, assignment, version.id, attemptId));
      if (open.id !== attemptId)
        throw new AppError(
          409,
          "QUIZ_OPEN_ELSEWHERE",
          "You already have this quiz open. Open it and hand it in there.",
        );
    }
    try {
      await bulkSaveAnswers(
        userId,
        attemptId,
        { answers: payload.answers },
        roles,
      );
    } catch (error) {
      // Handed in meanwhile, or its last day is over: the result says so.
      if (
        error instanceof AppError &&
        (error.code === "ATTEMPT_NOT_ACTIVE" ||
          error.code === "ATTEMPT_EXPIRED")
      )
        return submit(userId, attemptId, roles, { allowIncomplete: true });
      throw error;
    }
    return submit(userId, attemptId, roles, {
      allowIncomplete: payload.allowIncomplete === true,
    });
  }

  /**
   * The caller's own attempt, still open for answers. An attempt whose time
   * is up is closed here — its saved answers graded — before the error.
   */
  async function requireOwnedActiveAttempt(
    userId: string,
    attemptId: string,
    roles: readonly string[] = [],
  ) {
    const attempt = await repo.findAttempt(database, attemptId);
    if (!attempt || attempt.user_id !== userId)
      throw new AppError(404, "ATTEMPT_NOT_FOUND", "Quiz attempt not found.");
    const assignment = await getAssignment(attempt.assignment_id);
    await assertAssignmentAccess(
      assignment,
      await loadPlacement(assignment),
      userId,
      roles,
      "You need active course access to continue this Quiz.",
    );
    if (attempt.status !== "in_progress")
      throw new AppError(
        409,
        "ATTEMPT_NOT_ACTIVE",
        "This Quiz attempt is no longer active.",
      );
    const now = new Date();
    if (
      isPastDeadline(
        attemptDeadline(attempt, assignment),
        now,
        ANSWER_SAVE_GRACE_MS,
      )
    ) {
      await closer.closeIfOverdue(attemptId, now, ANSWER_SAVE_GRACE_MS);
      throw new AppError(
        409,
        "ATTEMPT_EXPIRED",
        "This Quiz attempt has expired.",
      );
    }
    return { attempt, assignment };
  }

  /**
   * An answer as it is stored: only the part its question type uses, and a
   * typed answer cleaned of what is not text (see quiz.text.ts). Option ids
   * sent with a short answer, or text sent with a choice, were stored as
   * they came.
   */
  function storedResponse(
    question: { question_type: string },
    response: QuizResponseValue,
  ): QuizResponseValue {
    return question.question_type === "short_answer"
      ? {
          selectedOptionIds: [],
          textResponse: cleanQuizTextAnswer(response.textResponse ?? ""),
        }
      : { selectedOptionIds: response.selectedOptionIds ?? [] };
  }

  function validateResponse(
    question: { question_type: string; answer_limits: unknown; id: string },
    response: QuizResponseValue,
    validOptionIds: Set<string>,
  ) {
    if (question.question_type === "short_answer") {
      if (
        response.textResponse !== undefined &&
        typeof response.textResponse !== "string"
      )
        throw new AppError(
          400,
          "INVALID_TEXT_RESPONSE",
          "Short answer response must be a text string.",
        );
      // Checked as it will be stored. The page refuses this before it is
      // sent; this is for whatever does not go through the page.
      const cleaned = cleanQuizTextAnswer(response.textResponse ?? "");
      if (hasUnsafeQuizAnswerContent(cleaned))
        throw new AppError(400, "UNSAFE_ANSWER", UNSAFE_QUIZ_ANSWER_MESSAGE);
      // An answer over its maximum is never saved. One under its minimum
      // is: the learner is still writing it, and submit checks it.
      if (
        answerLimitStatus(
          cleaned,
          shownAnswerLimits(question.question_type, question.answer_limits) ??
            LEGACY_ANSWER_LIMITS,
        ) === "too_long"
      )
        throw new AppError(
          400,
          "ANSWER_TOO_LONG",
          "A written answer is longer than its question allows. Shorten it, then try again.",
          answerIssues([question.id], "Too long"),
        );
      return;
    }
    const ids = response.selectedOptionIds ?? [];
    if (new Set(ids).size !== ids.length)
      throw new AppError(
        400,
        "DUPLICATE_OPTION_ID",
        "An answer contains a duplicate option.",
      );
    if (ids.some((id) => !validOptionIds.has(id)))
      throw new AppError(
        400,
        "INVALID_OPTION",
        "An answer references an option from another question.",
      );
    if (
      (question.question_type === "single_choice" ||
        question.question_type === "true_false") &&
      ids.length > 1
    )
      throw new AppError(
        400,
        "TOO_MANY_OPTIONS",
        "This question accepts only one option.",
      );
  }

  async function bulkSaveAnswers(
    userId: string,
    attemptId: string,
    payload: BulkQuizAnswersRequest,
    roles: readonly string[] = [],
  ) {
    const { attempt, assignment } = await requireOwnedActiveAttempt(
      userId,
      attemptId,
      roles,
    );
    // After the ownership check, so another user cannot spend this budget.
    // Answers are saved as the student goes, not only once all are filled.
    checkRateLimit(
      answerSaveTimestamps,
      attemptId,
      120,
      60_000,
      "Saving answers too rapidly. Please slow down.",
    );
    const ids = payload.answers.map((answer) => answer.questionId);
    if (new Set(ids).size !== ids.length)
      throw new AppError(
        400,
        "DUPLICATE_QUESTION_ID",
        "Each question may appear only once in a bulk answer snapshot.",
      );
    // Saving runs on every change the student makes. It only has to know
    // each question's type and which options are its own — not the key.
    const questions = await repo.listQuestionTypesByIds(
      database,
      attempt.quiz_version_id,
      ids,
    );
    if (questions.length !== ids.length)
      throw new AppError(
        400,
        "INVALID_QUESTION",
        "An answer references a question outside this Quiz version.",
      );
    const options = await repo.listOptionRefs(database, ids);
    for (const answer of payload.answers)
      validateResponse(
        questions.find((question) => question.id === answer.questionId)!,
        answer.responseValue,
        new Set(
          options
            .filter((option) => option.question_id === answer.questionId)
            .map((option) => option.id),
        ),
      );
    const now = new Date();
    await database.transaction().execute(async (trx) => {
      // Link first, then attempt: a removal waits for this save, or this
      // save finds the link removed and writes nothing.
      const lockedRow = await repo.lockAttemptForUpdate(trx, attemptId);
      const locked = lockedRow?.attempt;
      if (lockedRow && locked?.user_id === userId && !lockedRow.linkLive)
        throw new AppError(410, "QUIZ_REMOVED", "This quiz was removed.");
      if (
        !locked ||
        locked.user_id !== userId ||
        locked.status !== "in_progress"
      )
        throw new AppError(
          409,
          "ATTEMPT_NOT_ACTIVE",
          "This Quiz attempt is no longer active.",
        );
      // Nothing is written here when time is up: the attempt is closed,
      // with its saved answers graded, by the next read or submit.
      if (
        isPastDeadline(
          attemptDeadline(locked, assignment),
          now,
          ANSWER_SAVE_GRACE_MS,
        )
      )
        throw new AppError(
          409,
          "ATTEMPT_EXPIRED",
          "This Quiz attempt has expired.",
        );
      await repo.upsertAnswers(
        trx,
        payload.answers.map((answer) => ({
          id: crypto.randomUUID(),
          attempt_id: attemptId,
          question_id: answer.questionId,
          response_value: storedResponse(
            questions.find((question) => question.id === answer.questionId)!,
            answer.responseValue,
          ),
          is_correct: null,
          points_awarded: null,
          time_spent_seconds: answer.timeSpentSeconds ?? null,
          created_at: now,
          updated_at: now,
        })),
      );
    });
    return { saved: true as const };
  }

  /**
   * The result of an attempt read back from what was stored. Questions,
   * options and answers are loaded only as far as the result will show
   * them: nothing at all when it carries no answer list and the score is
   * already recorded.
   */
  async function readResult(attempt: AttemptRow, assignment: AssignmentRow) {
    const scope = resultScope(attempt, assignment);
    const questions =
      scope.includeFeedback || attempt.max_score === null
        ? await repo.listGradingQuestions(database, attempt.quiz_version_id, {
            prompt: scope.includeFeedback,
            explanation: scope.includeFeedback && scope.revealAnswers,
          })
        : [];
    const [options, answers] = scope.includeFeedback
      ? await Promise.all([
          repo.listKeyOptions(
            database,
            questions.map((question) => question.id),
            { feedback: scope.revealAnswers },
          ),
          repo.listAnswers(database, attempt.id),
        ])
      : [[], []];
    return presentAttemptResult({
      attempt,
      assignment,
      scope,
      questions,
      options,
      answers,
      previousAttempt: await previousAttemptOf(database, attempt),
    });
  }

  async function result(userId: string, attemptId: string) {
    const attempt = await repo.findAttempt(database, attemptId);
    if (!attempt || attempt.user_id !== userId)
      throw new AppError(404, "ATTEMPT_NOT_FOUND", "Quiz attempt not found.");
    return readResult(attempt, await getAssignment(attempt.assignment_id));
  }

  /**
   * Grades the attempt. Before the deadline every question must be
   * answered, unless the learner chose "Submit anyway" (`allowIncomplete`):
   * then blank and too-short answers score zero. At or after the deadline
   * the attempt is closed with whatever was saved, so a submit that arrives
   * a moment late — or the page's automatic submit when the countdown ends —
   * still produces a score.
   */
  async function submit(
    userId: string,
    attemptId: string,
    roles: readonly string[] = [],
    options: { allowIncomplete?: boolean } = {},
  ) {
    const existing = await repo.findAttempt(database, attemptId);
    if (!existing || existing.user_id !== userId)
      throw new AppError(404, "ATTEMPT_NOT_FOUND", "Quiz attempt not found.");
    const assignment = await getAssignment(existing.assignment_id);
    if (existing.status !== "in_progress")
      return readResult(existing, assignment);
    const placement = await loadPlacement(assignment);
    await assertAssignmentAccess(
      assignment,
      placement,
      userId,
      roles,
      "You need active course access to continue this Quiz.",
    );
    // The deadline is judged by when the submit arrived.
    const requestedAt = new Date();
    // Read before the transaction: it may look up the AI settings.
    const aiScoring = await grading.available();
    const graded = await database
      .transaction()
      .execute(async (trx): Promise<GradedAttempt | null> => {
        const lockedRow = await repo.lockAttemptForUpdate(trx, attemptId);
        const locked = lockedRow?.attempt;
        if (!lockedRow || !locked || locked.user_id !== userId)
          throw new AppError(
            404,
            "ATTEMPT_NOT_FOUND",
            "Quiz attempt not found.",
          );
        // Graded or closed by a concurrent request: report that outcome.
        if (locked.status !== "in_progress") return null;
        const deadline = attemptDeadline(locked, assignment);
        const timedOut =
          deadline !== null && isPastDeadline(deadline, requestedAt);
        return await gradeLockedAttempt(trx, {
          attempt: locked,
          assignment,
          linkLive: lockedRow.linkLive,
          // Closed now, after the AI check and the lock: the worker's wait
          // counts from here, so it never scores while this request does.
          now: new Date(),
          submittedAt: timedOut ? deadline : requestedAt,
          requireComplete: !timedOut,
          allowIncomplete: options.allowIncomplete === true,
          // Already loaded for the access check above.
          findCourse: () => Promise.resolve(placement.course),
          aiScoring,
        });
      });
    if (!graded) return result(userId, attemptId);
    if (graded.outcome === "submitted") {
      await scoreNow(attemptId);
      learningSignal.changed(userId, assignment.course_id);
      return result(userId, attemptId);
    }
    learningSignal.changed(userId, assignment.course_id);
    // Built from what was just graded; nothing is read a second time.
    return presentAttemptResult({
      ...graded,
      assignment,
      previousAttempt: await previousAttemptOf(database, existing),
    });
  }

  async function getAttempt(
    userId: string,
    attemptId: string,
    roles: readonly string[] = [],
  ) {
    const { attempt, assignment } = await requireOwnedActiveAttempt(
      userId,
      attemptId,
      roles,
    );
    return buildAttempt(attempt, assignment);
  }

  async function listMine(userId: string, assignmentId?: string) {
    const attempts = await repo.listAttemptHistory(
      database,
      userId,
      ATTEMPT_HISTORY_LIMIT,
      assignmentId,
    );
    return attempts.map((attempt) => ({
      id: attempt.id,
      attemptNumber: attempt.attempt_number,
      status: attempt.status,
      score: Number(attempt.score_percentage ?? 0),
      passed: Boolean(attempt.is_passed),
      submittedAt: toIso(attempt.submitted_at),
    }));
  }

  /** `courseId` reads that course's quizzes only (the editor's outline). */
  async function listAssignments(userId: string, courseId?: string) {
    const scopes = await accessService.listAccessScopes(database, userId);
    const freeCourseIds = new Set(
      await publishedFreeCourseIds.fetch(
        "all",
        () => repo.listPublishedFreeCourseIds(database),
        { tags: [cacheTags.catalog, cacheTags.site] },
      ),
    );
    const courseIds = [...new Set([...scopes.keys(), ...freeCourseIds])].filter(
      (id) => courseId === undefined || id === courseId,
    );
    const assignments = await repo.listAssignmentsForCourses(
      database,
      courseIds,
    );
    // Batched lookups instead of a query per assignment or per course.
    const [courseRows, quizRows, lessonRows, userAttempts, draftCourses] =
      await Promise.all([
        // A quiz in a course that went back to draft or was deleted after
        // the student got access is not offered. An archived course is here
        // only through the student's own grant, and its quizzes stay.
        repo.listLearnerCourseTitles(database, [
          ...new Set(assignments.map((assignment) => assignment.course_id)),
        ]),
        repo.listQuizzesByIds(database, [
          ...new Set(assignments.map((assignment) => assignment.quiz_id)),
        ]),
        repo.listLessonsByIds(database, [
          ...new Set(assignments.map((assignment) => assignment.lesson_id)),
        ]),
        repo.listAttemptsForAssignments(
          database,
          userId,
          assignments.map((assignment) => assignment.id),
        ),
        repo.listCoursesWithQuizzesInDraft(database, [
          ...new Set(assignments.map((assignment) => assignment.course_id)),
        ]),
      ]);
    const courseTitles = new Map(
      courseRows.map((course) => [course.id, course.title]),
    );
    const quizzesById = new Map(quizRows.map((quiz) => [quiz.id, quiz]));
    const lessonsById = new Map(
      lessonRows.map((lesson) => [lesson.id, lesson]),
    );
    const attemptsByAssignment = new Map<string, typeof userAttempts>();
    for (const attempt of userAttempts) {
      const current = attemptsByAssignment.get(attempt.assignment_id) ?? [];
      current.push(attempt);
      attemptsByAssignment.set(attempt.assignment_id, current);
    }
    const items = [];
    for (const assignment of assignments) {
      const quiz = quizzesById.get(assignment.quiz_id);
      const lesson = lessonsById.get(assignment.lesson_id);
      const courseTitle = courseTitles.get(assignment.course_id);
      // Unpublished lessons are left out, like the lesson itself is.
      if (
        !quiz ||
        // A quiz in draft, or in a course whose quizzes are in draft.
        quiz.status !== "published" ||
        draftCourses.has(assignment.course_id) ||
        !lesson ||
        lesson.course_id !== assignment.course_id ||
        !lesson.is_published ||
        courseTitle === undefined ||
        // Part of a course lists only its sections' quizzes.
        (!freeCourseIds.has(assignment.course_id) &&
          !scopeOpensSection(
            scopes.get(assignment.course_id) ?? null,
            lesson.section_id,
          ))
      )
        continue;
      const attempts = attemptsByAssignment.get(assignment.id) ?? [];
      // At most one attempt per assignment is in progress (partial unique index).
      const activeAttempt = attempts.find(
        (attempt) => attempt.status === "in_progress",
      );
      const gradedAttempts = attempts.filter(
        (attempt) => attempt.status === "graded",
      );
      const latestAttempt = attempts[0];
      items.push({
        id: assignment.id,
        courseId: assignment.course_id,
        lessonId: assignment.lesson_id,
        quizTitle: quiz.title,
        lessonTitle: lesson.title,
        courseTitle,
        maxAttempts: assignment.max_attempts,
        passPercentage: Number(assignment.pass_percentage),
        availableFrom: toIso(assignment.available_from),
        availableUntil: toIso(assignment.available_until),
        activeAttemptId: activeAttempt?.id ?? null,
        attemptCount: attempts.length,
        latestAttemptStatus: latestAttempt?.status ?? null,
        bestScore: gradedAttempts.length
          ? Math.max(
              ...gradedAttempts.map((attempt) =>
                Number(attempt.score_percentage ?? 0),
              ),
            )
          : null,
        latestPassed:
          latestAttempt?.is_passed === null ||
          latestAttempt?.is_passed === undefined
            ? null
            : Boolean(latestAttempt.is_passed),
      });
    }
    return { assignments: items };
  }

  return {
    start,
    copy,
    handInCopy,
    getAttempt,
    bulkSaveAnswers,
    submit,
    result,
    listMine,
    listAssignments,
  };
}
export type AttemptService = ReturnType<typeof createAttemptService>;
