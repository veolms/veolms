import crypto from "node:crypto";
import type { DatabaseExecutor, Json } from "@veolms/database";
import type {
  CreateQuizQuestionRequest,
  CreateQuizRequest,
  CreateQuizWithQuestionsRequest,
  RestoreQuizRequest,
  UpdateQuizQuestionRequest,
  UpdateQuizRequest,
} from "@veolms/contracts";
import { RESTORE_REFUSALS } from "@veolms/contracts";
import { cacheTags, invalidateCache } from "@veolms/api-core";
import { AppError } from "../../../lib/errors.ts";
import { createAssignmentService } from "../assignments/assignment.service.ts";
import * as repo from "../shared/quiz.repository.ts";
import { presentAssignment } from "../shared/quiz.presenters.ts";
import {
  assertAnswerLimitsFit,
  configurationOf,
  mergeAnswerLimitsIntoConfiguration,
  shownAnswerLimits,
} from "../shared/quiz.answer-limits.ts";
import {
  reachesEveryQuiz,
  requireAcademyId,
  type QuizActor,
  type QuizServiceOptions,
} from "../shared/quiz.types.ts";
import type { Permission } from "@veolms/contracts";

type QuizRow = NonNullable<Awaited<ReturnType<typeof repo.findQuiz>>>;

function iso(value: Date | null | undefined) {
  return value ? value.toISOString() : null;
}

/**
 * The options a question is stored with. A short answer is a free response:
 * the accepted answers an older editor still sends for it are dropped, not
 * refused, so that editor keeps working until it is updated.
 */
function questionOptions(
  payload: Pick<CreateQuizQuestionRequest, "questionType" | "options">,
) {
  return payload.questionType === "short_answer" ? [] : payload.options;
}

export function validateQuestionPayload(payload: CreateQuizQuestionRequest) {
  assertAnswerLimitsFit(payload.questionType, payload.answerLimits);
  if (payload.questionType === "true_false" && payload.options.length !== 2)
    throw new AppError(
      400,
      "INVALID_TRUE_FALSE_OPTIONS",
      "True/False questions require exactly two options.",
    );
  // A short answer is a free response and has no key, so it has no options
  // to check. Any that are sent are not stored (see questionOptions).
  if (payload.questionType !== "short_answer") {
    const correct = payload.options.filter((option) => option.isCorrect);
    if (correct.length === 0)
      throw new AppError(
        400,
        "QUESTION_NEEDS_CORRECT_OPTION",
        "Every question needs at least one correct option.",
      );
    if (payload.questionType === "single_choice" && correct.length !== 1)
      throw new AppError(
        400,
        "SINGLE_CHOICE_NEEDS_ONE_CORRECT_OPTION",
        "Single-choice questions require exactly one correct option.",
      );
  }
  const ids = payload.options.flatMap((option) =>
    option.id ? [option.id] : [],
  );
  if (new Set(ids).size !== ids.length)
    throw new AppError(
      400,
      "DUPLICATE_OPTION_ID",
      "Question options must be unique.",
    );
}

function isJsonObject(value: unknown): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createAuthoringService(options: QuizServiceOptions) {
  const { database, staticPages } = options;
  // A restored quiz is attached again as Assign attaches it.
  const assignmentService = createAssignmentService(options);

  async function requireQuiz(
    quizId: string,
    actor: QuizActor,
    permission: Permission,
  ) {
    return await authorizeQuiz(
      await repo.findQuiz(database, quizId),
      actor,
      permission,
    );
  }

  /** As `requireQuiz`, a deleted quiz included. */
  async function requireQuizWithDeleted(
    quizId: string,
    actor: QuizActor,
    permission: Permission,
  ) {
    return await authorizeQuiz(
      await repo.findQuizWithDeleted(database, quizId),
      actor,
      permission,
    );
  }

  async function authorizeQuiz<
    T extends { academy_id: string; creator_id: string },
  >(quiz: T | undefined, actor: QuizActor, permission: Permission) {
    if (!quiz) throw new AppError(404, "QUIZ_NOT_FOUND", "Quiz not found.");
    const currentAcademyId = await requireAcademyId(options);
    if (quiz.academy_id !== currentAcademyId)
      throw new AppError(404, "QUIZ_NOT_FOUND", "Quiz not found.");
    if (
      quiz.creator_id !== actor.id &&
      !(await reachesEveryQuiz(database, actor, permission))
    )
      throw new AppError(403, "FORBIDDEN", "You do not own this Quiz.");
    return quiz;
  }

  async function createQuiz(actor: QuizActor, payload: CreateQuizRequest) {
    const now = new Date();
    const quizId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    await database.transaction().execute(async (trx) => {
      await repo.insertQuiz(trx, {
        id: quizId,
        academy_id: await requireAcademyId(options),
        creator_id: actor.id,
        title: payload.title,
        description: payload.description ?? null,
        status: "draft",
        created_at: now,
        updated_at: now,
        deleted_at: null,
      });
      await repo.insertVersion(trx, {
        id: versionId,
        quiz_id: quizId,
        version_number: 1,
        instructions: payload.instructions ?? null,
        created_at: now,
        published_at: null,
      });
    });
    return presentQuizById(quizId, actor);
  }

  async function createQuizWithQuestions(
    actor: QuizActor,
    payload: CreateQuizWithQuestionsRequest,
  ) {
    for (const question of payload.questions) {
      validateQuestionPayload(question);
    }

    const now = new Date();
    const quizId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const questionRows = payload.questions.map((question, position) => ({
      id: crypto.randomUUID(),
      quiz_version_id: versionId,
      question_type: question.questionType,
      prompt: question.prompt,
      points: question.points,
      position: question.position ?? position,
      configuration: mergeAnswerLimitsIntoConfiguration({
        existing: {},
        answerLimits: question.answerLimits,
        questionType: question.questionType,
        previousType: null,
      }),
      explanation: question.explanation ?? null,
      importance: question.importance ?? null,
      category: question.category ?? null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    }));
    const optionRows = payload.questions.flatMap((question, questionIndex) =>
      questionOptions(question).map((option, position) => ({
        id: option.id ?? crypto.randomUUID(),
        question_id: questionRows[questionIndex]!.id,
        option_text: option.text,
        is_correct: option.isCorrect,
        feedback: option.feedback || null,
        weight: option.weight ?? (option.isCorrect ? 1 : 0),
        position: option.position ?? position,
        created_at: now,
        updated_at: now,
      })),
    );

    await database.transaction().execute(async (trx) => {
      await repo.insertQuiz(trx, {
        id: quizId,
        academy_id: await requireAcademyId(options),
        creator_id: actor.id,
        title: payload.title,
        description: payload.description ?? null,
        status: "draft",
        created_at: now,
        updated_at: now,
        deleted_at: null,
      });
      await repo.insertVersion(trx, {
        id: versionId,
        quiz_id: quizId,
        version_number: 1,
        instructions: payload.instructions ?? null,
        created_at: now,
        published_at: null,
      });
      await repo.insertQuestions(trx, questionRows);
      await repo.insertOptions(trx, optionRows);
    });

    return presentQuizById(quizId, actor);
  }

  /**
   * The quiz library. A summary per quiz, counted in one query: the list
   * shows a title, a status and two counts, never a question.
   */
  async function listMine(actor: QuizActor) {
    const rows = await repo.listQuizSummaries(
      database,
      (await reachesEveryQuiz(database, actor, "quiz.read"))
        ? { academyId: await requireAcademyId(options) }
        : { creatorId: actor.id },
    );
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      updatedAt: row.updated_at.toISOString(),
      questionCount: Number(row.question_count ?? 0),
      publishedVersionCount: Number(row.published_version_count ?? 0),
      inNote: Boolean(row.in_note),
    }));
  }

  /**
   * The quiz as its author edits it. Questions are loaded for one version
   * only — the draft, or the newest version when nothing is in draft — which
   * is the one the editor works on. Earlier versions are listed by number so
   * one can be picked for an assignment.
   */
  async function presentQuiz(quiz: QuizRow, actor: QuizActor) {
    const [versions, assignmentRows] = await Promise.all([
      repo.listVersions(database, quiz.id),
      repo.listAssignmentsForQuizzes(database, [quiz.id]),
    ]);
    const editable =
      versions.find((version) => !version.published_at) ?? versions.at(-1);
    const questions = editable
      ? await repo.listQuestions(database, editable.id)
      : [];
    const options = await repo.listOptions(
      database,
      questions.map((question) => question.id),
    );
    // What learners get from each published version (the lesson may sit on
    // an older one): one count query, and the loaded draft is not read twice.
    const publishedIds = versions
      .filter((version) => version.published_at)
      .map((version) => version.id);
    const counts = await repo.countQuestionsByVersion(
      database,
      publishedIds.filter((id) => id !== editable?.id),
    );
    if (editable && publishedIds.includes(editable.id)) {
      counts.set(editable.id, questions.length);
    }
    const learnerAttemptCount = await repo.countLearnerAttemptingUsers(
      database,
      {
        assignmentIds: assignmentRows.map((assignment) => assignment.id),
        actorId: actor.id,
      },
    );
    return {
      id: quiz.id,
      title: quiz.title,
      description: quiz.description,
      status: quiz.status,
      versions: versions.map((version) => ({
        id: version.id,
        versionNumber: version.version_number,
        publishedAt: iso(version.published_at),
        questionCount: counts.get(version.id) ?? null,
      })),
      editableVersion: editable
        ? {
            id: editable.id,
            instructions: editable.instructions,
            publishedAt: iso(editable.published_at),
            questions: questions.map((question) => ({
              id: question.id,
              questionType: question.question_type,
              prompt: question.prompt,
              points: Number(question.points),
              explanation: question.explanation,
              options: options
                .filter((option) => option.question_id === question.id)
                .map((option) => ({
                  id: option.id,
                  text: option.option_text,
                  isCorrect: option.is_correct,
                  feedback: option.feedback,
                })),
              importance: question.importance,
              category: question.category,
              answerLimits: shownAnswerLimits(
                question.question_type,
                configurationOf(question.configuration).answerLimits,
              ),
            })),
          }
        : null,
      assignments: assignmentRows.map(presentAssignment),
      learnerAttemptCount,
    };
  }

  /** For a caller that has already been authorized for this quiz. */
  async function presentQuizById(quizId: string, actor: QuizActor) {
    const quiz = await repo.findQuiz(database, quizId);
    if (!quiz) throw new AppError(404, "QUIZ_NOT_FOUND", "Quiz not found.");
    return presentQuiz(quiz, actor);
  }

  async function getQuiz(actor: QuizActor, quizId: string) {
    return presentQuiz(await requireQuiz(quizId, actor, "quiz.read"), actor);
  }

  async function getEditableVersion(trx: DatabaseExecutor, quizId: string) {
    // Two edits at once would both make the next version.
    await requireQuizLock(trx, quizId);
    const draft = await repo.findLatestVersion(trx, quizId, false);
    if (draft) return draft;
    const latest = await repo.listVersions(trx, quizId);
    const source = latest.at(-1);
    if (!source)
      throw new AppError(409, "QUIZ_VERSION_MISSING", "Quiz has no version.");
    const now = new Date();
    const version = await repo.insertVersion(trx, {
      id: crypto.randomUUID(),
      quiz_id: quizId,
      version_number:
        Math.max(...latest.map((item) => item.version_number)) + 1,
      instructions: source.instructions,
      created_at: now,
      published_at: null,
    });
    const questions = await repo.listQuestions(trx, source.id);
    const options = await repo.listOptions(
      trx,
      questions.map((question) => question.id),
    );
    // The copy is written in two statements, not two per question.
    const copies = questions.map((question) => ({
      source: question,
      id: crypto.randomUUID(),
    }));
    await repo.insertQuestions(
      trx,
      copies.map(({ source: question, id }) => ({
        id,
        quiz_version_id: version.id,
        question_type: question.question_type,
        prompt: question.prompt,
        points: question.points,
        position: question.position,
        // Remember which published question this copy came from, so an
        // edit addressed to the published id reaches the right draft row.
        configuration: {
          ...(isJsonObject(question.configuration)
            ? question.configuration
            : {}),
          sourceQuestionId: question.id,
        },
        explanation: question.explanation,
        importance: question.importance,
        category: question.category,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      })),
    );
    await repo.insertOptions(
      trx,
      copies.flatMap(({ source: question, id }) =>
        options
          .filter((option) => option.question_id === question.id)
          .map((option) => ({
            id: crypto.randomUUID(),
            question_id: id,
            option_text: option.option_text,
            is_correct: option.is_correct,
            feedback: option.feedback,
            weight: option.weight,
            position: option.position,
            created_at: now,
            updated_at: now,
          })),
      ),
    );
    return version;
  }

  /**
   * Resolve a question against the editable snapshot. If the caller loaded a
   * published version before the first edit, its question IDs belong to that
   * immutable snapshot. Match that source question to its copy in the draft
   * so edits never mutate an attempt's pinned data. The copy records the id
   * it was made from; position and prompt are only a fallback for drafts
   * cloned before that was recorded — two questions can share a position
   * after a delete and an add, and matching on it edited the wrong one.
   */
  async function getEditableQuestion(
    trx: DatabaseExecutor,
    quizId: string,
    questionId: string,
  ) {
    let version = await repo.findLatestVersion(trx, quizId, false);
    if (version) {
      const draftQuestion = (
        await repo.listQuestionsByIds(trx, version.id, [questionId])
      )[0];
      if (draftQuestion) return { version, question: draftQuestion };
    }

    const sourceVersion = await repo.findLatestVersion(trx, quizId, true);
    if (!sourceVersion) {
      throw new AppError(404, "QUESTION_NOT_FOUND", "Question not found.");
    }
    const sourceQuestion = (
      await repo.listQuestionsByIds(trx, sourceVersion.id, [questionId])
    )[0];
    if (!sourceQuestion) {
      throw new AppError(404, "QUESTION_NOT_FOUND", "Question not found.");
    }

    version = await getEditableVersion(trx, quizId);
    const draftQuestions = await repo.listQuestions(trx, version.id);
    const question =
      draftQuestions.find(
        (candidate) =>
          isJsonObject(candidate.configuration) &&
          candidate.configuration.sourceQuestionId === sourceQuestion.id,
      ) ??
      draftQuestions.find(
        (candidate) => candidate.position === sourceQuestion.position,
      ) ??
      draftQuestions.find(
        (candidate) => candidate.prompt === sourceQuestion.prompt,
      );
    if (!question) {
      throw new AppError(
        409,
        "QUESTION_VERSION_MAPPING_FAILED",
        "The question could not be mapped to the editable Quiz version.",
      );
    }
    return { version, question };
  }

  async function updateQuiz(
    actor: QuizActor,
    quizId: string,
    payload: UpdateQuizRequest,
  ) {
    await requireQuiz(quizId, actor, "quiz.settings.update");
    await database.transaction().execute(async (trx) => {
      if (payload.title !== undefined || payload.description !== undefined)
        await repo.updateQuiz(trx, quizId, {
          title: payload.title,
          description: payload.description,
        });
      if (payload.instructions !== undefined) {
        const version = await getEditableVersion(trx, quizId);
        await repo.updateVersion(trx, version.id, {
          instructions: payload.instructions,
        });
      }
    });
    return presentQuizById(quizId, actor);
  }

  async function addQuestion(
    actor: QuizActor,
    quizId: string,
    payload: CreateQuizQuestionRequest,
  ) {
    await requireQuiz(quizId, actor, "quiz.questions.manage");
    validateQuestionPayload(payload);
    const questionId = crypto.randomUUID();
    await database.transaction().execute(async (trx) => {
      const version = await getEditableVersion(trx, quizId);
      await repo.insertQuestion(trx, {
        id: questionId,
        quiz_version_id: version.id,
        question_type: payload.questionType,
        prompt: payload.prompt,
        points: payload.points,
        position:
          payload.position ?? (await repo.countQuestions(trx, version.id)),
        configuration: mergeAnswerLimitsIntoConfiguration({
          existing: {},
          answerLimits: payload.answerLimits,
          questionType: payload.questionType,
          previousType: null,
        }),
        explanation: payload.explanation ?? null,
        importance: payload.importance ?? null,
        category: payload.category ?? null,
        created_at: new Date(),
        updated_at: new Date(),
        deleted_at: null,
      });
      await repo.insertOptions(
        trx,
        questionOptions(payload).map((option, position) => ({
          id: option.id ?? crypto.randomUUID(),
          question_id: questionId,
          option_text: option.text,
          is_correct: option.isCorrect,
          feedback: option.feedback || null,
          weight: option.weight ?? (option.isCorrect ? 1 : 0),
          position: option.position ?? position,
          created_at: new Date(),
          updated_at: new Date(),
        })),
      );
    });
    return presentQuizById(quizId, actor);
  }

  async function updateQuestion(
    actor: QuizActor,
    quizId: string,
    questionId: string,
    payload: UpdateQuizQuestionRequest,
  ) {
    await requireQuiz(quizId, actor, "quiz.questions.manage");
    await database.transaction().execute(async (trx) => {
      const editable = await getEditableQuestion(trx, quizId, questionId);
      const currentOptions = await repo.listOptions(trx, [
        editable.question.id,
      ]);
      const next = {
        questionType: payload.questionType ?? editable.question.question_type,
        prompt: payload.prompt ?? editable.question.prompt,
        points: payload.points ?? Number(editable.question.points),
        position: payload.position ?? editable.question.position,
        explanation:
          payload.explanation !== undefined
            ? payload.explanation
            : editable.question.explanation,
        options:
          payload.options ??
          currentOptions.map((option) => ({
            text: option.option_text,
            isCorrect: option.is_correct,
            feedback: option.feedback,
            weight: Number(option.weight),
            position: option.position,
          })),
        answerLimits: payload.answerLimits,
      } as CreateQuizQuestionRequest;
      validateQuestionPayload(next);
      await repo.updateQuestion(trx, editable.question.id, {
        question_type: next.questionType,
        prompt: next.prompt,
        points: next.points,
        position: next.position,
        explanation: next.explanation,
        // Omitted (undefined) leaves the stars and the category as they
        // are; null clears them.
        importance: payload.importance,
        category: payload.category,
        configuration: mergeAnswerLimitsIntoConfiguration({
          existing: editable.question.configuration,
          answerLimits: payload.answerLimits,
          questionType: next.questionType,
          previousType: editable.question.question_type,
        }),
      });
      // Options are rewritten when new ones are sent, and removed when the
      // question is, or has just become, a short answer.
      if (payload.options || next.questionType === "short_answer") {
        const currentOptionIds = new Set(
          currentOptions.map((option) => option.id),
        );
        await repo.deleteOptions(trx, editable.question.id);
        await repo.insertOptions(
          trx,
          questionOptions(next).map((option, position) => ({
            id:
              option.id && currentOptionIds.has(option.id)
                ? option.id
                : crypto.randomUUID(),
            question_id: editable.question.id,
            option_text: option.text,
            is_correct: option.isCorrect,
            feedback: option.feedback || null,
            weight: option.weight ?? (option.isCorrect ? 1 : 0),
            position: option.position ?? position,
            created_at: new Date(),
            updated_at: new Date(),
          })),
        );
      }
    });
    return presentQuizById(quizId, actor);
  }

  async function deleteQuestion(
    actor: QuizActor,
    quizId: string,
    questionId: string,
  ) {
    await requireQuiz(quizId, actor, "quiz.questions.manage");
    await database.transaction().execute(async (trx) => {
      const editable = await getEditableQuestion(trx, quizId, questionId);
      await repo.softDeleteQuestion(trx, editable.question.id);
    });
    return { success: true as const };
  }

  /** Locks the quiz for a publish or hide; a quiz deleted meanwhile is gone. */
  async function requireQuizLock(trx: DatabaseExecutor, quizId: string) {
    if (!(await repo.lockQuiz(trx, quizId)))
      throw new AppError(404, "QUIZ_NOT_FOUND", "Quiz not found.");
  }

  /**
   * Freezes the quiz's draft questions as a version, the one a lecture
   * can carry. The quiz is then shown to learners, unless `visibility` is
   * "draft": attached but kept hidden until it is published (owner,
   * 23 Nov 2026).
   */
  async function publish(
    actor: QuizActor,
    quizId: string,
    visibility: "draft" | "published" = "published",
  ) {
    await requireQuiz(quizId, actor, "quiz.publish");
    await database.transaction().execute(async (trx) => {
      await requireQuizLock(trx, quizId);
      await publishLocked(trx, quizId, visibility);
    });
    return presentQuizById(quizId, actor);
  }

  /** Publish's work, with the quiz already locked by the caller. */
  async function publishLocked(
    trx: DatabaseExecutor,
    quizId: string,
    visibility: "draft" | "published",
  ) {
    const version = await repo.findLatestVersion(trx, quizId, false);
    if (!version)
      throw new AppError(
        409,
        "QUIZ_VERSION_MISSING",
        "Quiz has no draft version.",
      );
    const questions = await repo.listQuestions(trx, version.id);
    if (!questions.length)
      throw new AppError(
        400,
        "QUIZ_NEEDS_QUESTION",
        "Add at least one question before publishing.",
      );
    const options = await repo.listOptions(
      trx,
      questions.map((question) => question.id),
    );
    for (const question of questions) {
      const questionOptions = options.filter(
        (option) => option.question_id === question.id,
      );
      validateQuestionPayload({
        questionType: question.question_type,
        prompt: question.prompt,
        points: Number(question.points),
        position: question.position,
        explanation: question.explanation,
        options: questionOptions.map((option) => ({
          id: option.id,
          text: option.option_text,
          isCorrect: option.is_correct,
          weight: Number(option.weight),
          position: option.position,
        })),
      });
    }
    await repo.updateVersion(trx, version.id, { published_at: new Date() });
    await repo.updateQuiz(trx, quizId, { status: visibility });
  }

  /**
   * Shows the quiz to learners ("published") or hides it again ("draft"),
   * wherever it is attached. Publishing a quiz whose questions were never
   * frozen freezes them first, as Publish does. Taken under the same lock as
   * Publish, so a hide and a publish never cross.
   */
  async function setStatus(
    actor: QuizActor,
    quizId: string,
    status: "draft" | "published",
  ) {
    await requireQuiz(quizId, actor, "quiz.publish");
    await database.transaction().execute(async (trx) => {
      await requireQuizLock(trx, quizId);
      if (
        status === "published" &&
        !(await repo.findLatestVersion(trx, quizId, true))
      ) {
        await publishLocked(trx, quizId, "published");
      } else {
        await repo.updateQuiz(trx, quizId, { status });
      }
    });
    return presentQuizById(quizId, actor);
  }

  async function deleteQuiz(actor: QuizActor, quizId: string) {
    await requireQuiz(quizId, actor, "quiz.delete");
    // Courses whose lesson turns back into a video lesson: their cached
    // content is cleared once this has committed.
    const changedCourseIds = new Set<string>();
    // The quiz and the lessons it turns into video lessons share one stamp,
    // so a restore can turn exactly those back into quiz lessons.
    const deletedAt = new Date();
    await database.transaction().execute(async (trx) => {
      // The quiz's row first: a second delete waits here, then finds the quiz
      // already deleted and leaves the first one's time and work as they are.
      if (!(await repo.lockQuiz(trx, quizId))) return;
      // The links are marked removed first: their row locks make a start
      // that is in flight either finish before the close below or be refused.
      // The rows this returns are exactly the links cleaned up below.
      const assignments = await repo.removeAssignmentsByQuizId(
        trx,
        quizId,
        deletedAt,
      );
      // Learners' attempts stay. Attempts still open are closed without a
      // score, so nothing is graded later.
      await repo.expireOpenAttemptsOnAssignments(
        trx,
        assignments.map((assignment) => assignment.id),
        new Date(),
      );
      // Result notices not sent yet go with the quiz.
      await repo.cancelQueuedQuizNotices(
        trx,
        assignments.map((assignment) => assignment.id),
      );
      const lessonIds = assignments
        .map((a) => a.lesson_id)
        .filter((id): id is string => Boolean(id));
      if (lessonIds.length > 0) {
        // The lesson no longer has the quiz. A lesson that held more stays
        // as it is; one left with nothing is hidden from learners (owner,
        // 17 Dec 2026), and those who finished it keep their stored credit.
        await repo.takeQuizOutOfLessons(trx, lessonIds, deletedAt);
        for (const assignment of assignments) {
          if (assignment.lesson_id) changedCourseIds.add(assignment.course_id);
        }
      }
      await repo.softDeleteQuiz(trx, quizId, deletedAt);
    });
    invalidateCache([...changedCourseIds].map((id) => cacheTags.course(id)));
    // The public course page lists quizzes: rebuild it so signed-out visitors
    // stop seeing the quiz icon.
    for (const courseId of changedCourseIds)
      staticPages?.requestRefresh({ courseId });
    return { success: true as const };
  }

  /**
   * Brings a deleted quiz back: shown to learners when a version of it was
   * ever published, otherwise a draft. `deleteQuiz` marked the quiz and its
   * lesson links removed at one moment, and those links come back as they
   * were, with the learners' attempts on them. For any that cannot (the
   * lesson has another quiz now, or the link was never there), the page that
   * deleted it sends them again; each is attached as Assign attaches one,
   * with Assign's checks but no new notice to learners. A lesson the delete
   * turned into a video lesson, and hid, is a quiz lesson again, shown again.
   * A quiz that is not deleted is left as it is.
   */
  async function restoreQuiz(
    actor: QuizActor,
    quizId: string,
    payload: RestoreQuizRequest,
  ) {
    const quiz = await requireQuizWithDeleted(quizId, actor, "quiz.delete");
    if (!quiz.deleted_at) return { success: true as const };
    const lessonIds = payload.assignments.map((item) => item.lessonId);
    const courseOfLesson = new Map(
      (await repo.listLessonsByIds(database, lessonIds)).map(
        (lesson) => [lesson.id, lesson.course_id] as const,
      ),
    );
    const attachments = payload.assignments.map(
      ({ lessonId, ...assignment }) => {
        const courseId = courseOfLesson.get(lessonId);
        if (!courseId)
          throw new AppError(
            404,
            "LESSON_NOT_FOUND",
            "Course lesson not found.",
          );
        return { courseId, lessonId, assignment };
      },
    );
    // Assign attaches whichever quiz the version belongs to: only this
    // quiz's versions are taken.
    for (const { assignment } of attachments) {
      const version = await repo.findVersion(
        database,
        assignment.quizVersionId,
      );
      if (version?.quiz_id !== quizId)
        throw new AppError(
          400,
          "QUIZ_VERSION_MISMATCH",
          "The selected Quiz version does not belong to the Quiz.",
        );
    }
    // Looked up here, not inside the transaction: its connection is busy.
    const academyId = await options.getAcademyId();
    const restored = await database.transaction().execute(async (trx) => {
      // Locked, and looked at again: a restore sent twice waits here, then
      // finds the quiz restored and does nothing.
      const deleted = await repo.lockDeletedQuiz(trx, quizId);
      if (!deleted?.deleted_at) return null;
      // The stamp of the delete being undone, read under the lock.
      const deletedAt = deleted.deleted_at;
      // The delete keeps the status. A quiz deleted before it did is
      // "archived": it comes back shown when a version was ever published.
      const status =
        deleted.status !== "archived"
          ? deleted.status
          : (await repo.findLatestVersion(trx, quizId, true))
            ? "published"
            : "draft";
      await repo.restoreQuiz(trx, quizId, status);
      // The links the delete took away come back as they were, with the
      // learners' attempts on them. A lesson that has another quiz since is
      // left to Assign below, which refuses it.
      const revivedLinks = await repo.reviveRemovedAssignments(
        trx,
        quizId,
        deletedAt,
      );
      const revived = new Set(revivedLinks.map((link) => link.lesson_id));
      // The lessons come from the links the delete stamped, not only from
      // what the page sent, so a stale page cannot leave one behind.
      await repo.restoreRevertedQuizLessons(
        trx,
        [...new Set([...lessonIds, ...revived])],
        deletedAt,
        revived,
      );
      for (const { courseId, lessonId, assignment } of attachments) {
        if (revived.has(lessonId)) continue;
        // Its learners were told when it was first attached.
        await assignmentService.assign(actor, courseId, lessonId, assignment, {
          executor: trx,
          notify: false,
          academyId,
        });
      }
      return new Set([
        ...revivedLinks.map((link) => link.course_id),
        ...attachments.map((item) => item.courseId),
      ]);
    });
    if (!restored) return { success: true as const };
    // As the delete: the courses whose lessons changed are cleared, and the
    // public course pages show the quiz again.
    invalidateCache([...restored].map((id) => cacheTags.course(id)));
    for (const courseId of restored) staticPages?.requestRefresh({ courseId });
    return { success: true as const };
  }

  /**
   * The copy a delete sent with a published question's id reached, as
   * `getEditableQuestion` resolves it: the draft's copy of it. Undefined when
   * nothing of it is deleted; refused when its copy was deleted and published
   * since, and 404 when no copy can be found, so a restore never answers
   * success having restored nothing.
   */
  async function findDeletedCopy(
    trx: DatabaseExecutor,
    quizId: string,
    source: {
      id: string;
      quiz_version_id: string;
      position: number;
      prompt: string;
    },
  ): Promise<
    | { id: string; deleted_at: Date | null; published_at: Date | null }
    | undefined
  > {
    const copies = await repo.listQuestionCopies(trx, quizId, source.id);
    const draftCopy = copies.find((row) => !row.published_at);
    if (draftCopy) return draftCopy;
    // Deleted in a draft that has been published since.
    const deletedCopy = copies.find((row) => row.deleted_at);
    if (deletedCopy) return deletedCopy;
    const draft = await repo.findLatestVersion(trx, quizId, false);
    const latest = await repo.findLatestVersion(trx, quizId, true);
    if (!draft) {
      // The question, or a copy of it, is live: nothing is deleted.
      if (latest?.id === source.quiz_version_id || copies.length > 0)
        return undefined;
      throw new AppError(
        409,
        RESTORE_REFUSALS.publishedSince,
        "The quiz was published after this question was deleted.",
      );
    }
    // A draft cloned before copies recorded their source: matched by place,
    // then by prompt, as `getEditableQuestion` does, a deleted row first.
    const rows = await repo.listQuestionsWithDeleted(trx, draft.id);
    const recordsSources = rows.some(
      (row) =>
        isJsonObject(row.configuration) &&
        typeof row.configuration.sourceQuestionId === "string",
    );
    const match = (deleted: boolean) => {
      const candidates = rows.filter(
        (row) => Boolean(row.deleted_at) === deleted,
      );
      return (
        candidates.find((row) => row.position === source.position) ??
        candidates.find((row) => row.prompt === source.prompt)
      );
    };
    const copy =
      !recordsSources && latest?.id === source.quiz_version_id
        ? (match(true) ?? match(false))
        : undefined;
    if (!copy)
      throw new AppError(404, "QUESTION_NOT_FOUND", "Question not found.");
    return { id: copy.id, deleted_at: copy.deleted_at, published_at: null };
  }

  /**
   * Brings back a question deleted from the quiz's draft. The id is the one
   * the delete was sent: the draft question's, or the published question's
   * whose draft copy was deleted (as `getEditableQuestion` resolves it).
   * Once the draft it was deleted from is published it stays deleted
   * (PUBLISHED_SINCE). A question that is not deleted is left as it is.
   */
  async function restoreQuestion(
    actor: QuizActor,
    quizId: string,
    questionId: string,
  ) {
    const quiz = await requireQuizWithDeleted(
      quizId,
      actor,
      "quiz.questions.manage",
    );
    if (quiz.deleted_at)
      throw new AppError(
        409,
        RESTORE_REFUSALS.parentDeleted,
        "This quiz was deleted, so its questions cannot be restored.",
      );
    await database.transaction().execute(async (trx) => {
      // The quiz's row first, as Publish takes it: a restore never changes
      // the questions a Publish is freezing, and a Publish that comes after
      // reads the restored question (or finds it still deleted).
      if (!(await repo.lockQuiz(trx, quizId)))
        throw new AppError(
          409,
          RESTORE_REFUSALS.parentDeleted,
          "This quiz was deleted, so its questions cannot be restored.",
        );
      const itself = await repo.findQuestionWithDeleted(
        trx,
        quizId,
        questionId,
      );
      if (!itself)
        throw new AppError(404, "QUESTION_NOT_FOUND", "Question not found.");
      // A published question that is not deleted was deleted through its
      // copy in the draft.
      const deleted =
        !itself.published_at || itself.deleted_at
          ? itself
          : await findDeletedCopy(trx, quizId, itself);
      if (!deleted?.deleted_at) return;
      if (deleted.published_at)
        throw new AppError(
          409,
          RESTORE_REFUSALS.publishedSince,
          "The quiz was published after this question was deleted.",
        );
      await repo.restoreQuestion(trx, deleted.id);
    });
    return { success: true as const };
  }

  return {
    createQuiz,
    createQuizWithQuestions,
    listMine,
    getQuiz,
    updateQuiz,
    deleteQuiz,
    restoreQuiz,
    addQuestion,
    updateQuestion,
    deleteQuestion,
    restoreQuestion,
    publish,
    setStatus,
  };
}
export type AuthoringService = ReturnType<typeof createAuthoringService>;
