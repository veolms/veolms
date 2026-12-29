import crypto from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type {
  CodingDifficulty,
  CodingExerciseKind,
  CodingFile,
  CodingLesson,
  CodingTestResult,
  EditorLabFiles,
  CodingPracticeStats,
  LecturePracticeResponse,
  PracticeCoursesResponse,
  SaveCodingDraftRequest,
  SealingKeyResponse,
  SendAttemptRequest,
  SubmitCodingRequest,
  SubmitCodingResponse,
} from "@veolms/contracts";
import { CODING_LIMITS } from "@veolms/contracts";
import { createCache } from "@veolms/api-core";
import { openAttempt, SealError } from "@veolms/code-checker/seal";
import { withLocalCommit, type DatabaseExecutor } from "@veolms/database";
import { AppError } from "../../../lib/errors.ts";
import { isOpenFreeCourse, scopeOpensSection } from "../../access/index.ts";
import { mayManageCourse } from "../../courses/shared/courses.utils.ts";
import type { StreakThresholdPolicy } from "../../platform/index.ts";
import { createLearningSignalService } from "../../notifications/learning-signal.service.ts";
import { buildCheckInput } from "../check/check-input.ts";
import {
  checkInlineWaitMs,
  retryDelayMs,
  type CodeCheckRunner,
} from "../check/check-runner.ts";
import type { SealingKeys } from "../check/sealing-keys.ts";
import * as repo from "../shared/coding.repository.ts";
import {
  presentChecked,
  presentState,
  presentSubmission,
  readContent,
  readFiles,
  readResults,
  readSettings,
  solutionAllowed,
  type AssignmentRow,
  type VersionRow,
} from "../shared/coding.presenters.ts";
import {
  expectedTests,
  totalBytes,
  type CodingContent,
} from "../shared/coding.suite.ts";
import {
  CodingErrors,
  isAdmin,
  type CodingActor,
  type CodingServiceOptions,
} from "../shared/coding.types.ts";

/**
 * Published versions never change, so a version read once serves every
 * learner of every process until it is evicted. Drafts are never put here:
 * learners only ever get the version their lesson pins.
 */
const publishedVersions = createCache<{
  row: VersionRow;
  content: CodingContent;
}>({
  name: "coding.published-versions",
  ttlMs: 30 * 60_000,
  maxBytes: 16 * 1024 * 1024,
});

/**
 * Why a lab cannot sit in a lesson's note, or null when it can. Answers for
 * the notes feature so it never reads coding tables itself.
 */
export async function noteLabProblem(
  db: DatabaseExecutor,
  assignmentId: string,
  lessonId: string,
): Promise<"other_lesson" | "unpublished" | "deleted" | null> {
  const row = await repo.findAssignmentRow(db, assignmentId);
  if (!row) return "deleted";
  if (row.lesson_id !== lessonId) return "other_lesson";
  if (row.exercise_version_id === null) return "unpublished";
  return null;
}

/**
 * Title and kind of each lab of this lesson. A deleted lab and a lab of
 * another lesson are left out: its problem says why, and its title is not
 * shown to someone who may not see that lesson's labs.
 */
export async function noteLabDetails(
  db: DatabaseExecutor,
  lessonId: string,
  assignmentIds: readonly string[],
): Promise<
  Map<string, { title: string; kind: CodingExerciseKind; noteOnly: boolean }>
> {
  const found = new Map<
    string,
    { title: string; kind: CodingExerciseKind; noteOnly: boolean }
  >();
  for (const id of assignmentIds) {
    const row = await repo.findAssignmentRow(db, id);
    if (!row || row.lesson_id !== lessonId) continue;
    const exercise = await repo.findExercise(db, row.exercise_id);
    if (exercise) {
      found.set(id, {
        title: exercise.title,
        kind: exercise.kind as CodingExerciseKind,
        noteOnly: row.note_only,
      });
    }
  }
  return found;
}

/** The lesson's published labs, note-only ones too, for the notes editor's picker. */
export async function listNoteLabs(
  db: DatabaseExecutor,
  lessonId: string,
  userId: string,
) {
  const rows = await repo.listLecturePractice(
    db,
    lessonId,
    userId,
    false,
    true,
  );
  return rows.map((row) => ({
    assignmentId: row.id,
    title: row.title,
    kind: row.kind as CodingExerciseKind,
    estimatedMinutes: row.estimated_minutes,
    noteOnly: row.note_only,
  }));
}

const SUBMISSION_HISTORY_LIMIT = 20;
/** Coding seconds the first save of a question may count. */
const FIRST_ACTIVITY_ALLOWANCE_SECONDS = 120;

/** Today's date (YYYY-MM-DD) in a time zone. */
function localDate(now: Date, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

const dayNumber = (date: string) =>
  Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/**
 * Days in a row with a submit. The current run counts if it reaches today
 * or yesterday (today's practice may not have happened yet).
 */
export function streakOf(days: readonly string[], today: string) {
  const sorted = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  let previous: number | null = null;
  for (const day of sorted) {
    const number = dayNumber(day);
    run = previous !== null && number - previous === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    previous = number;
  }
  const last = previous;
  const current =
    last !== null && dayNumber(today) - last <= 1 && dayNumber(today) >= last
      ? run
      : 0;
  return { current, best };
}

export interface LearnerServiceOptions extends CodingServiceOptions {
  /** Read on every check, so flow tests can swap the runner under a built app. */
  runner: () => CodeCheckRunner;
  /** The keys that open sealed attempts from the extension. */
  sealing: SealingKeys;
  logger?: Pick<FastifyBaseLogger, "error">;
}

/** The course and lesson a published lab is on, for a post about it. */
export async function findLabPlace(db: DatabaseExecutor, assignmentId: string) {
  return await repo.findAssignment(db, assignmentId);
}

/** Who may open a lesson's practice: the learner routes and the lab's posts. */
export function createPracticeAccess({
  database,
  courseService,
  accessService,
}: Pick<
  LearnerServiceOptions,
  "database" | "courseService" | "accessService"
>) {
  /**
   * Who may practise a lesson: the rule lesson playback applies. Admins,
   * the course's creator and staff who manage it always; anyone on a
   * preview lesson; anyone on a free course that is not restricted; anyone
   * else while they hold the course (and the lesson's section, for part of
   * a course). An unpublished lesson or course answers "not found".
   */
  async function requireLessonAccess(
    actor: CodingActor,
    assignment: Pick<AssignmentRow, "course_id" | "lesson_id">,
  ) {
    const course = await courseService.findCourseById(assignment.course_id);
    if (!course || course.deleted_at) throw CodingErrors.assignmentNotFound();
    const isManager =
      isAdmin(actor) ||
      course.creator_id === actor.id ||
      (await mayManageCourse(
        database,
        course,
        actor.id,
        actor.roles,
        "coding.read",
      ));
    if (isManager) return { course, isManager };
    if (!assignment.lesson_id) return await requireCourseAccess(actor, course);
    const content = await courseService.getCourseContent(course);
    const lesson = content.lessons.find(
      (item) => item.id === assignment.lesson_id,
    );
    if (
      !lesson?.is_published ||
      !(await accessService.isCourseOpenToLearner(database, actor.id, course))
    )
      throw CodingErrors.assignmentNotFound();
    if (lesson.is_preview) return { course, isManager };
    if (
      isOpenFreeCourse({
        pricing_type: content.pricing?.pricing_type,
        access_type: content.accessRule?.access_type,
      })
    )
      return { course, isManager };
    const scope = await accessService.getAccessScope(
      database,
      actor.id,
      course.id,
    );
    if (!scope)
      throw new AppError(
        403,
        "COURSE_ACCESS_REQUIRED",
        "Get the course to practise this lesson.",
      );
    if (!scopeOpensSection(scope, lesson.section_id))
      throw new AppError(
        403,
        "LESSON_ACCESS_DENIED",
        "This lesson is not part of your access to the course.",
      );
    return { course, isManager };
  }

  /**
   * The course's practice list (not under a lecture): open to whoever holds
   * any part of the course, and to everyone on an open free course.
   */
  async function requireCourseAccess(
    actor: CodingActor,
    course: NonNullable<
      Awaited<ReturnType<typeof courseService.findCourseById>>
    >,
  ) {
    if (
      !(await accessService.isCourseOpenToLearner(database, actor.id, course))
    )
      throw CodingErrors.assignmentNotFound();
    const content = await courseService.getCourseContent(course);
    if (
      isOpenFreeCourse({
        pricing_type: content.pricing?.pricing_type,
        access_type: content.accessRule?.access_type,
      })
    )
      return { course, isManager: false };
    const scope = await accessService.getAccessScope(
      database,
      actor.id,
      course.id,
    );
    if (!scope)
      throw new AppError(
        403,
        "COURSE_ACCESS_REQUIRED",
        "Get the course to practise.",
      );
    return { course, isManager: false };
  }

  /** Refuses a caller who may not open the lab, as its files are refused. */
  async function requireLabAccess(actor: CodingActor, assignmentId: string) {
    const assignment = await repo.findAssignment(database, assignmentId);
    if (!assignment) throw CodingErrors.assignmentNotFound();
    await requireLessonAccess(actor, assignment);
  }

  return { requireLessonAccess, requireCourseAccess, requireLabAccess };
}

export function createLearnerService(options: LearnerServiceOptions) {
  const { database, courseService, accessService, activityCredit } = options;
  const learningSignal =
    options.learningSignal ?? createLearningSignalService({ database });
  const { requireLessonAccess, requireCourseAccess } =
    createPracticeAccess(options);

  async function loadVersion(versionId: string) {
    return await publishedVersions.fetch(versionId, async () => {
      const row = await repo.findVersion(database, versionId);
      if (!row) throw CodingErrors.assignmentNotFound();
      return { row, content: readContent(row) };
    });
  }

  /**
   * The lessons of a course whose practice this learner may open, by the
   * rule of requireLessonAccess: every published lesson for staff, on an
   * open free course and for whoever holds the course (their sections);
   * otherwise only the free-preview lessons. Null: every lesson.
   */
  async function practisableLessons(
    actor: CodingActor,
    courseId: string,
  ): Promise<Set<string> | null> {
    const course = await courseService.findCourseById(courseId);
    if (!course || course.deleted_at) throw CodingErrors.assignmentNotFound();
    const isManager =
      isAdmin(actor) ||
      course.creator_id === actor.id ||
      (await mayManageCourse(
        database,
        course,
        actor.id,
        actor.roles,
        "coding.read",
      ));
    if (isManager) return null;
    if (
      !(await accessService.isCourseOpenToLearner(database, actor.id, course))
    )
      throw CodingErrors.assignmentNotFound();
    const content = await courseService.getCourseContent(course);
    const published = content.lessons.filter((lesson) => lesson.is_published);
    if (
      isOpenFreeCourse({
        pricing_type: content.pricing?.pricing_type,
        access_type: content.accessRule?.access_type,
      })
    )
      return new Set(published.map((lesson) => lesson.id));
    const scope = await accessService.getAccessScope(
      database,
      actor.id,
      course.id,
    );
    return new Set(
      published
        .filter(
          (lesson) =>
            lesson.is_preview ||
            (scope ? scopeOpensSection(scope, lesson.section_id) : false),
        )
        .map((lesson) => lesson.id),
    );
  }

  /**
   * The course's practice by lecture, with how far this learner got: the
   * lessons list marks the lectures that have some. Only lectures the
   * learner can open are listed (a free preview's, without the course).
   */
  async function listCoursePractice(
    actor: CodingActor,
    courseId: string,
  ): Promise<LecturePracticeResponse> {
    const open = await practisableLessons(actor, courseId);
    // Staff who manage the course (open === null) see drafts too.
    const rows = (
      await repo.listCoursePractice(database, courseId, actor.id, open === null)
    ).filter((row) => open === null || open.has(row.lesson_id));
    return { items: await presentPracticeItems(courseId, rows) };
  }

  /**
   * List rows with what the practice list shows: the lecture and section,
   * topics, and whether it is a timed round; in curriculum order.
   */
  async function presentPracticeItems(
    courseId: string,
    rows: Array<{
      id: string;
      lesson_id: string | null;
      exercise_version_id: string | null;
      title: string;
      kind: CodingExerciseKind;
      difficulty: CodingDifficulty;
      estimated_minutes: number;
      attempts_count: number | null;
      first_passed_at: Date | null;
    }>,
  ): Promise<LecturePracticeResponse["items"]> {
    const course = await courseService.findCourseById(courseId);
    const [content, details] = await Promise.all([
      course ? courseService.getCourseContent(course) : null,
      repo.listPracticeDetails(
        database,
        rows.map((row) => row.id),
      ),
    ]);
    const lessons = new Map(
      (content?.lessons ?? []).map((lesson) => [lesson.id, lesson]),
    );
    const sections = new Map(
      (content?.sections ?? []).map((section) => [section.id, section]),
    );
    const extra = new Map(details.map((row) => [row.id, row]));
    const place = (lessonId: string | null) => {
      const lesson = lessonId ? lessons.get(lessonId) : undefined;
      const section = lesson ? sections.get(lesson.section_id) : undefined;
      return [section?.position ?? 1e9, lesson?.position ?? 1e9] as const;
    };
    const ordered = rows
      .map((row, index) => ({ row, index, at: place(row.lesson_id) }))
      .sort(
        (left, right) =>
          left.at[0] - right.at[0] ||
          left.at[1] - right.at[1] ||
          left.index - right.index,
      );
    return ordered.map(({ row }) => {
      const lesson = row.lesson_id ? lessons.get(row.lesson_id) : undefined;
      const section = lesson ? sections.get(lesson.section_id) : undefined;
      const more = extra.get(row.id);
      const settings = more
        ? readSettings(more.settings)
        : { mode: "practice" as const, timeLimitMinutes: null };
      return {
        assignmentId: row.id,
        lessonId: row.lesson_id,
        title: row.title,
        kind: row.kind,
        difficulty: row.difficulty,
        estimatedMinutes: row.estimated_minutes,
        status: row.first_passed_at
          ? ("done" as const)
          : (row.attempts_count ?? 0) > 0
            ? ("started" as const)
            : ("new" as const),
        lessonTitle: lesson?.title ?? null,
        sectionTitle: section?.title ?? null,
        topics: more?.topics ?? [],
        mode: settings.mode,
        timeLimitMinutes: settings.timeLimitMinutes,
        ...(row.exercise_version_id === null ? { draft: true } : {}),
      };
    });
  }

  async function requireAssignment(assignmentId: string) {
    const assignment = await repo.findAssignment(database, assignmentId);
    if (!assignment) throw CodingErrors.assignmentNotFound();
    return assignment;
  }

  /**
   * A lecture's practice: its published questions, with how far this
   * learner got. Drafts are not listed.
   */
  async function listLecturePractice(
    actor: CodingActor,
    courseId: string,
    lessonId: string,
  ): Promise<LecturePracticeResponse> {
    // The lesson must be the named course's: staff of one course read
    // another's practice titles by naming their own course.
    if (!(await courseService.findLessonById(courseId, lessonId))) {
      throw CodingErrors.assignmentNotFound();
    }
    const { isManager } = await requireLessonAccess(actor, {
      course_id: courseId,
      lesson_id: lessonId,
    });
    const rows = await repo.listLecturePractice(
      database,
      lessonId,
      actor.id,
      isManager,
    );
    return { items: await presentPracticeItems(courseId, rows) };
  }

  /**
   * Staff open the newest version (a draft, or edits not yet published) as
   * a student sees it: no learner state, no saved code, never cached (a
   * draft still changes). Anyone else gets "not found", as for any draft.
   */
  async function previewPractice(
    actor: CodingActor,
    assignmentId: string,
  ): Promise<CodingLesson> {
    const row = await repo.findAssignmentRow(database, assignmentId);
    if (!row) throw CodingErrors.assignmentNotFound();
    const { isManager } = await requireLessonAccess(actor, row);
    if (!isManager) throw CodingErrors.assignmentNotFound();
    const [version, exercise, lesson] = await Promise.all([
      repo.findLatestVersion(database, row.exercise_id),
      repo.findExercise(database, row.exercise_id),
      row.lesson_id
        ? courseService.findLessonById(row.course_id, row.lesson_id)
        : null,
    ]);
    if (!version || !exercise) throw CodingErrors.assignmentNotFound();
    const content = readContent(version);
    return {
      assignment: {
        id: row.id,
        courseId: row.course_id,
        lessonId: row.lesson_id,
        lessonTitle: lesson?.title ?? null,
        required: row.required,
        solutionPolicy: row.solution_policy,
        solutionAfterFailedSubmits: row.solution_after_failed_submits,
      },
      exercise: {
        id: exercise.id,
        versionId: version.id,
        title: exercise.title,
        kind: exercise.kind,
        difficulty: exercise.difficulty,
        estimatedMinutes: exercise.estimated_minutes,
        statement: content.statement,
        starterFiles: content.starterFiles.filter((file) => !file.hidden),
        supportFiles: content.starterFiles.filter((file) => file.hidden),
        entry: content.entry,
        tests: content.tests,
        hints: content.hints,
        settings: content.settings,
        suiteHash: version.suite_hash,
        topics: exercise.topics ?? [],
        hasEditorial:
          content.editorial.trim().length > 0 ||
          content.solutionFiles.length > 0,
      },
      // A student who has not started; staff may open the editorial.
      state: { ...presentState(row, null), solutionAvailable: true },
      draft: null,
      preview: true,
    };
  }

  /** One practice exercise with the learner's state and newest code. */
  async function getPractice(
    actor: CodingActor,
    assignmentId: string,
    options: { preview?: boolean } = {},
  ): Promise<CodingLesson> {
    if (options.preview) return await previewPractice(actor, assignmentId);
    const live = await repo.findAssignment(database, assignmentId);
    // Not published yet: staff see it as a preview; others, not found.
    if (!live) return await previewPractice(actor, assignmentId);
    const assignment = live;
    await requireLessonAccess(actor, assignment);
    const [{ row: version, content }, exercise, state, code] =
      await Promise.all([
        loadVersion(assignment.exercise_version_id),
        repo.findExercise(database, assignment.exercise_id),
        repo.findLearnerState(database, actor.id, assignment.id),
        repo.findLatestCode(database, actor.id, assignment.id),
      ]);
    if (!exercise) throw CodingErrors.assignmentNotFound();
    const lesson = assignment.lesson_id
      ? await courseService.findLessonById(
          assignment.course_id,
          assignment.lesson_id,
        )
      : null;
    return {
      assignment: {
        id: assignment.id,
        courseId: assignment.course_id,
        lessonId: assignment.lesson_id,
        lessonTitle: lesson?.title ?? null,
        required: assignment.required,
        solutionPolicy: assignment.solution_policy,
        solutionAfterFailedSubmits: assignment.solution_after_failed_submits,
      },
      exercise: {
        id: exercise.id,
        versionId: assignment.exercise_version_id,
        title: exercise.title,
        kind: exercise.kind,
        difficulty: exercise.difficulty,
        estimatedMinutes: exercise.estimated_minutes,
        statement: content.statement,
        starterFiles: content.starterFiles.filter((file) => !file.hidden),
        supportFiles: content.starterFiles.filter((file) => file.hidden),
        entry: content.entry,
        tests: content.tests,
        hints: content.hints,
        settings: content.settings,
        suiteHash: version.suite_hash,
        topics: exercise.topics ?? [],
        hasEditorial:
          content.editorial.trim().length > 0 ||
          content.solutionFiles.length > 0,
      },
      state: presentState(assignment, state),
      draft: code
        ? {
            versionId: code.exercise_version_id,
            files: readFiles(code.files),
            updatedAt: code.updated_at.toISOString(),
          }
        : null,
    };
  }

  /**
   * A lab's files for the VS Code extension: the visible starter files and the
   * learner's draft, never tests, hidden files or the solution. Online-only
   * kinds (web, react) are refused. The lock is the one getPractice applies.
   */
  async function editorLabFiles(
    actor: CodingActor,
    assignmentId: string,
  ): Promise<EditorLabFiles> {
    const assignment = await requireAssignment(assignmentId);
    await requireLessonAccess(actor, assignment);
    const [{ content }, exercise, code] = await Promise.all([
      loadVersion(assignment.exercise_version_id),
      repo.findExercise(database, assignment.exercise_id),
      repo.findLatestCode(database, actor.id, assignment.id),
    ]);
    if (!exercise) throw CodingErrors.assignmentNotFound();
    if (exercise.kind !== "function" && exercise.kind !== "node") {
      throw new AppError(400, "LAB_ONLINE_ONLY", "This lab runs online only.");
    }
    const visible = content.starterFiles.filter((file) => !file.hidden);
    const plain = ({ path, content }: CodingFile) => ({ path, content });
    return {
      assignmentId: assignment.id,
      courseId: assignment.course_id,
      lessonId: assignment.lesson_id,
      title: exercise.title,
      kind: exercise.kind,
      entry: content.entry,
      versionId: assignment.exercise_version_id,
      editable: visible.filter((file) => !file.readOnly).map(plain),
      readOnly: visible.filter((file) => file.readOnly).map(plain),
      draft: code
        ? {
            versionId: code.exercise_version_id,
            files: readFiles(code.files).map(plain),
            updatedAt: code.updated_at.toISOString(),
          }
        : null,
    };
  }

  /**
   * Only the starter's visible, editable files are the learner's to send;
   * read-only and hidden files always come from the exercise.
   */
  function assertLearnerFiles(content: CodingContent, files: CodingFile[]) {
    const editable = new Set(
      content.starterFiles
        .filter((file) => !file.hidden && !file.readOnly)
        .map((file) => file.path),
    );
    for (const file of files) {
      if (!editable.has(file.path))
        throw new AppError(
          400,
          "CODING_UNKNOWN_FILE",
          `${file.path} is not a file of this exercise.`,
        );
    }
    if (totalBytes(files) > CODING_LIMITS.maxSubmissionBytes)
      throw new AppError(
        400,
        "CODING_TOO_LARGE",
        "Your code is too large to save. Remove what the exercise does not need.",
      );
    return files.map((file) => ({ path: file.path, content: file.content }));
  }

  async function saveDraft(
    actor: CodingActor,
    assignmentId: string,
    payload: SaveCodingDraftRequest,
  ) {
    const assignment = await requireAssignment(assignmentId);
    await requireLessonAccess(actor, assignment);
    const { content } = await loadVersion(assignment.exercise_version_id);
    const files = assertLearnerFiles(content, payload.files);
    const now = new Date();
    // A draft lost in a failover only costs the last edits, which the
    // device still holds: it need not wait for the standby. The threshold is
    // read before the transaction opens so it holds no second connection.
    const thresholdPolicy = await activityCredit.loadThresholdPolicy();
    await withLocalCommit(database, async (trx) => {
      await repo.upsertDraft(trx, {
        userId: actor.id,
        assignmentId,
        versionId: payload.versionId,
        files,
        now,
      });
      await creditActivity(trx, actor.id, assignment.course_id, {
        assignmentId,
        activeSeconds: payload.activeSeconds ?? 0,
        completions: 0,
        now,
        thresholdPolicy,
      });
    });
    return { savedAt: now.toISOString() };
  }

  /**
   * Counts coding time (capped by the time since the last credit) and a
   * first solve into the learner's day: streak, goal, calendar.
   */
  async function creditActivity(
    trx: DatabaseExecutor,
    userId: string,
    courseId: string,
    input: {
      assignmentId: string;
      activeSeconds: number;
      completions: number;
      now: Date;
      thresholdPolicy: StreakThresholdPolicy;
    },
  ) {
    const seconds =
      input.activeSeconds > 0
        ? await repo.addActiveSeconds(trx, {
            userId,
            assignmentId: input.assignmentId,
            claimed: input.activeSeconds,
            firstAllowance: FIRST_ACTIVITY_ALLOWANCE_SECONDS,
            maxGap: CODING_LIMITS.maxActiveSecondsPerSave,
            now: input.now,
          })
        : 0;
    if (seconds > 0 || input.completions > 0)
      await activityCredit.credit(trx, {
        userId,
        courseId,
        seconds,
        completions: input.completions,
        thresholdPolicy: input.thresholdPolicy,
      });
  }

  type PublishedAssignment = Awaited<ReturnType<typeof requireAssignment>>;

  /** One attempt of one learner, whichever door it came in by. */
  interface AttemptInput {
    source: "website" | "editor";
    attemptId: string | null;
    versionId: string;
    suiteHash: string;
    files: CodingFile[];
    clientResults: CodingTestResult[];
    durationMs: number | null;
    solveSeconds: number | null;
    activeSeconds: number;
    /** When the learner's computer made it (editor attempts); never trusted past now. */
    madeAt?: Date;
  }

  interface Verdict {
    passed: boolean;
    passedCount: number;
    totalCount: number;
    failedTestIds: string[];
    results: unknown;
    /** Null when no checker ran. */
    nodeVersion: string | null;
    /** Whether the server ran the checker (false: the learner's report was kept). */
    rerun: boolean;
  }

  /**
   * The one place a verdict is counted: the row leaves "checking", the
   * learner's state moves, the first pass credits the day, old failed
   * attempts lose their code. Null when the row was no longer "checking"
   * (another finisher got there first): nothing is counted twice.
   */
  async function settle(
    trx: DatabaseExecutor,
    input: {
      row: {
        id: string;
        userId: string;
        assignmentId: string;
        versionId: string;
        source: "website" | "editor";
        solveSeconds: number | null;
      };
      courseId: string;
      verdict: Verdict;
      activeSeconds: number;
      now: Date;
      thresholdPolicy: StreakThresholdPolicy;
    },
  ) {
    const { row, verdict, now } = input;
    const finished = await repo.finishCheck(trx, {
      id: row.id,
      passed: verdict.passed,
      passedCount: verdict.passedCount,
      totalCount: verdict.totalCount,
      failedTestIds: verdict.failedTestIds,
      results: verdict.results,
      serverNodeVersion: verdict.nodeVersion,
      rerun: verdict.rerun,
      now,
    });
    if (!finished) return null;
    const state = await repo.recordAttempt(trx, {
      userId: row.userId,
      assignmentId: row.assignmentId,
      versionId: row.versionId,
      submissionId: row.id,
      passed: verdict.passed,
      solveSeconds: row.solveSeconds,
      now,
    });
    // The upsert row-locks the learner's state: only the submission it
    // recorded as the first pass is the first pass, even when two checks
    // settle at once (in the same millisecond too).
    const firstPass =
      verdict.passed && state.first_pass_submission_id === row.id;
    await creditActivity(trx, row.userId, input.courseId, {
      assignmentId: row.assignmentId,
      activeSeconds: input.activeSeconds,
      completions: firstPass ? 1 : 0,
      now,
      thresholdPolicy: input.thresholdPolicy,
    });
    if (!verdict.passed) {
      if (row.source === "editor")
        await repo.pruneEditorAttempts(trx, {
          userId: row.userId,
          assignmentId: row.assignmentId,
          keep: CODING_LIMITS.keptEditorAttempts,
        });
      else
        await repo.pruneFailedSubmissions(trx, {
          userId: row.userId,
          assignmentId: row.assignmentId,
          keep: CODING_LIMITS.keptFailedSubmissions,
        });
    }
    return { firstPass };
  }

  /** The stored submission as the submit answer. */
  async function answerRow(
    assignment: Pick<
      AssignmentRow,
      "solution_policy" | "solution_after_failed_submits"
    >,
    submissionId: string,
  ): Promise<SubmitCodingResponse> {
    const row = await repo.findSubmissionById(database, submissionId);
    if (!row) throw CodingErrors.attemptNotFound();
    const state = await repo.findLearnerState(
      database,
      row.user_id,
      row.assignment_id,
    );
    return presentChecked(assignment, row, state);
  }

  /**
   * Re-runs a "checking" attempt on the server and counts the server's
   * verdict. Never rejects: a check that cannot run (checker down, any
   * error) stays "checking", is logged, and is retried later without being
   * counted. Used by the inline wait and the sweep.
   */
  async function finishPendingCheck(submissionId: string): Promise<void> {
    let tries = 0;
    try {
      const row = await repo.findSubmissionById(database, submissionId);
      if (!row || row.status !== "checking") return;
      tries = row.check_tries;
      const assignment = await repo.findAssignmentRow(
        database,
        row.assignment_id,
      );
      const exercise = assignment
        ? await repo.findExercise(database, assignment.exercise_id)
        : null;
      if (!assignment || !exercise)
        throw new Error("The lab is gone; its attempt cannot be checked.");
      if (exercise.kind !== "function" && exercise.kind !== "node")
        throw new Error(`A ${exercise.kind} lab has no server check.`);
      // A trusting runner would turn the stored client report into a pass the
      // server never checked: leave the row for a server that can run code
      // (or for the give-up after a day).
      const runner = options.runner();
      if (runner.kind === "trust")
        throw new Error(
          "This server does not run lab code; it cannot check it.",
        );
      const { content } = await loadVersion(row.exercise_version_id);
      const run = await runner.check(
        buildCheckInput(exercise.kind, content, readFiles(row.files)),
        readResults(row.client_results),
      );
      const verdict: Verdict = {
        passed: run.failedTestIds.length === 0,
        passedCount: run.passedCount,
        totalCount: run.totalCount,
        failedTestIds: run.failedTestIds,
        results: run.results,
        nodeVersion: run.nodeVersion,
        rerun: true,
      };
      const now = new Date();
      const thresholdPolicy = await activityCredit.loadThresholdPolicy();
      const work = (trx: DatabaseExecutor) =>
        settle(trx, {
          row: {
            id: row.id,
            userId: row.user_id,
            assignmentId: row.assignment_id,
            versionId: row.exercise_version_id,
            source: row.source,
            solveSeconds: row.solve_seconds,
          },
          courseId: assignment.course_id,
          verdict,
          activeSeconds: 0,
          now,
          thresholdPolicy,
        });
      const settled = verdict.passed
        ? await database.transaction().execute(work)
        : await withLocalCommit(database, work);
      if (!settled) return;
      if (settled.firstPass)
        learningSignal.changed(row.user_id, assignment.course_id);
      learningSignal.codingChecked(row.user_id, {
        assignmentId: row.assignment_id,
        submissionId: row.id,
        attemptId: row.attempt_id,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      options.logger?.error(
        { err: error, submissionId },
        "A lab check could not finish; it will be retried.",
      );
      try {
        await repo.failCheck(database, {
          id: submissionId,
          error: message,
          giveUp: false,
          nextAt: new Date(Date.now() + retryDelayMs(tries)),
        });
      } catch (failure) {
        options.logger?.error(
          { err: failure, submissionId },
          "A failed lab check could not be marked for retry.",
        );
      }
    }
  }

  /**
   * Stores one attempt and decides what it counts as. The learner's own run
   * only says "passed" or "failed": a failed run is stored as it is, a
   * passing run of a node or function lab waits for the server's own re-run
   * (a pass counts only on the server's word), and web and react labs, or a
   * server set to trust, keep the learner's report. A pass completes no
   * lesson and no certificate (those read `learning_progress` alone).
   */
  async function recordChecked(
    actor: CodingActor,
    assignment: PublishedAssignment,
    input: AttemptInput,
  ): Promise<SubmitCodingResponse> {
    if (input.versionId !== assignment.exercise_version_id)
      throw CodingErrors.versionChanged();
    const { row: version, content } = await loadVersion(
      assignment.exercise_version_id,
    );
    if (input.suiteHash !== version.suite_hash)
      throw CodingErrors.versionChanged();
    const files = assertLearnerFiles(content, input.files);

    const expected = expectedTests(content.tests);
    const reported = new Map(
      input.clientResults.map((result) => [result.id, result]),
    );
    if (
      reported.size !== input.clientResults.length ||
      reported.size !== expected.length ||
      expected.some((test) => !reported.has(test.id))
    )
      throw new AppError(
        400,
        "CODING_RESULTS_MISMATCH",
        "The results do not match this exercise's tests. Reload the lesson and submit again.",
      );
    const failedTestIds = expected
      .filter((test) => !reported.get(test.id)!.passed)
      .map((test) => test.id);
    // With no tests, a submit is the learner marking their practice done.
    const clientPassed = failedTestIds.length === 0;
    // Nothing written passes no test, whatever the report says.
    if (
      clientPassed &&
      expected.length > 0 &&
      content.starterFiles.some((file) => !file.hidden && !file.readOnly) &&
      files.every((file) => file.content.trim() === "")
    )
      throw new AppError(
        400,
        "CODING_EMPTY",
        "There is no code to check yet. Write your answer, then submit.",
      );
    const results = expected.map((test) => {
      const result = reported.get(test.id)!;
      return {
        id: test.id,
        passed: result.passed,
        ms: result.ms,
        // jsonb cannot hold NUL; a sealed attempt skips the website's NUL guard.
        message: result.message?.replaceAll("\u0000", "").slice(0, 500),
      };
    });

    const exercise = await repo.findExercise(database, assignment.exercise_id);
    if (!exercise) throw CodingErrors.assignmentNotFound();
    // The extension only sends labs the server can re-run.
    if (
      input.source === "editor" &&
      exercise.kind !== "function" &&
      exercise.kind !== "node"
    )
      throw CodingErrors.attemptBroken();
    // Only a claimed pass needs checking; with no tests there is nothing to run.
    const serverChecks =
      clientPassed &&
      expected.length > 0 &&
      (exercise.kind === "function" || exercise.kind === "node") &&
      options.runner().kind !== "trust";

    const submissionId = crypto.randomUUID();
    const now = new Date();
    const createdAt =
      input.madeAt && input.madeAt.getTime() < now.getTime()
        ? input.madeAt
        : now;
    // Read before the transaction opens, so it never needs a second
    // connection while it holds one.
    const thresholdPolicy = await activityCredit.loadThresholdPolicy();
    const row = {
      id: submissionId,
      userId: actor.id,
      assignmentId: assignment.id,
      versionId: version.id,
      suiteHash: version.suite_hash,
      attemptId: input.attemptId,
      source: input.source,
      files,
      clientPassed,
      clientResults: results,
      durationMs: input.durationMs,
      solveSeconds: input.solveSeconds,
      now,
      createdAt,
    };

    if (serverChecks) {
      // Stored as "checking" first, so a crash or a slow checker loses nothing.
      // Normal commit (waits for the standby): clients stop retrying once told
      // "checking", so this row is the only copy the sweep can finish.
      const stored = await database.transaction().execute(async (trx) => {
        const inserted = await repo.insertCheckingSubmission(trx, row);
        if (inserted?.inserted)
          await creditActivity(trx, actor.id, assignment.course_id, {
            assignmentId: assignment.id,
            activeSeconds: input.activeSeconds,
            completions: 0,
            now,
            thresholdPolicy,
          });
        return inserted;
      });
      if (!stored) throw CodingErrors.attemptConflict();
      if (stored.inserted) {
        // finishPendingCheck never rejects; past the wait it finishes by itself.
        const finishing = finishPendingCheck(stored.id);
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          finishing,
          new Promise((resolve) => {
            timer = setTimeout(resolve, checkInlineWaitMs());
          }),
        ]);
        clearTimeout(timer);
      }
      return await answerRow(assignment, stored.id);
    }

    const work = async (trx: DatabaseExecutor) => {
      const inserted = await repo.insertCheckingSubmission(trx, row);
      if (!inserted) throw CodingErrors.attemptConflict();
      if (!inserted.inserted)
        return { id: inserted.id, firstPass: false, inserted: false };
      const settled = await settle(trx, {
        row: {
          id: inserted.id,
          userId: actor.id,
          assignmentId: assignment.id,
          versionId: version.id,
          source: input.source,
          solveSeconds: input.solveSeconds,
        },
        courseId: assignment.course_id,
        verdict: {
          passed: clientPassed,
          passedCount: expected.length - failedTestIds.length,
          totalCount: expected.length,
          failedTestIds,
          results,
          nodeVersion: null,
          rerun: false,
        },
        activeSeconds: input.activeSeconds,
        now,
        thresholdPolicy,
      });
      return {
        id: inserted.id,
        firstPass: settled?.firstPass ?? false,
        inserted: true,
      };
    };
    // A pass completes the lesson, so it waits for the standby like any
    // other record a learner relies on; a failed attempt does not.
    const done = clientPassed
      ? await database.transaction().execute(work)
      : await withLocalCommit(database, work);
    if (done.firstPass) learningSignal.changed(actor.id, assignment.course_id);
    // The extension's other windows learn the verdict from this signal too.
    if (done.inserted && input.source === "editor")
      learningSignal.codingChecked(actor.id, {
        assignmentId: assignment.id,
        submissionId: done.id,
        attemptId: input.attemptId,
      });
    return await answerRow(assignment, done.id);
  }

  /** The answer to an attempt id this learner already sent, or null when it is new. */
  async function answerEarlierAttempt(
    actor: CodingActor,
    assignment: PublishedAssignment,
    attemptId: string | undefined,
  ): Promise<SubmitCodingResponse | null> {
    if (!attemptId) return null;
    const existing = await repo.findSubmissionByAttempt(database, {
      userId: actor.id,
      attemptId,
    });
    if (!existing) return null;
    if (existing.assignment_id !== assignment.id)
      throw CodingErrors.attemptConflict();
    return await answerRow(assignment, existing.id);
  }

  /** Records one submit from the website: the browser ran every test of the pinned version. */
  async function submit(
    actor: CodingActor,
    assignmentId: string,
    payload: SubmitCodingRequest,
  ): Promise<SubmitCodingResponse> {
    const assignment = await requireAssignment(assignmentId);
    await requireLessonAccess(actor, assignment);
    // A retry of a submit whose answer was lost: answer the first one.
    const earlier = await answerEarlierAttempt(
      actor,
      assignment,
      payload.attemptId,
    );
    if (earlier) return earlier;
    return await recordChecked(actor, assignment, {
      source: "website",
      attemptId: payload.attemptId ?? null,
      versionId: payload.versionId,
      suiteHash: payload.suiteHash,
      files: payload.files,
      clientResults: payload.results,
      durationMs: payload.durationMs ?? null,
      solveSeconds: payload.solveSeconds ?? null,
      activeSeconds: payload.activeSeconds ?? 0,
    });
  }

  /** The public key the extension seals attempts to. */
  function sealingKey(): SealingKeyResponse {
    if (!options.sealing.current) throw CodingErrors.sealingUnavailable();
    return options.sealing.current;
  }

  /**
   * A sealed attempt from the extension: opened here, then checked like a
   * website submit. Sending the same attempt id again answers the first one.
   */
  async function sendAttempt(
    actor: CodingActor,
    assignmentId: string,
    body: SendAttemptRequest,
  ): Promise<SubmitCodingResponse> {
    const assignment = await requireAssignment(assignmentId);
    await requireLessonAccess(actor, assignment);
    let plain;
    try {
      plain = openAttempt(body.envelope, options.sealing.privateKeys);
    } catch (error) {
      if (error instanceof SealError && error.code === "UNKNOWN_KEY")
        throw CodingErrors.unknownKey();
      throw CodingErrors.attemptBroken();
    }
    if (
      plain.assignmentId !== assignmentId ||
      // jsonb cannot hold NUL; broken so the extension drops it, not retries.
      plain.files.some((file) => file.content.includes("\u0000"))
    )
      throw CodingErrors.attemptBroken();
    const earlier = await answerEarlierAttempt(
      actor,
      assignment,
      plain.attemptId,
    );
    if (earlier) return earlier;
    return await recordChecked(actor, assignment, {
      source: "editor",
      attemptId: plain.attemptId,
      versionId: plain.versionId,
      suiteHash: plain.suiteHash,
      files: plain.files,
      clientResults: plain.results,
      durationMs: plain.durationMs,
      madeAt: new Date(plain.madeAt),
      // Not 0: the extension has no timer and no activity ledger.
      solveSeconds: null,
      activeSeconds: 0,
    });
  }

  /** One attempt of mine, as the submit answered it. */
  async function getAttempt(
    actor: CodingActor,
    assignmentId: string,
    attemptId: string,
  ): Promise<SubmitCodingResponse> {
    const assignment = await requireAssignment(assignmentId);
    await requireLessonAccess(actor, assignment);
    const row = await repo.findSubmissionByAttempt(database, {
      userId: actor.id,
      attemptId,
    });
    if (!row || row.assignment_id !== assignmentId)
      throw CodingErrors.attemptNotFound();
    return await answerRow(assignment, row.id);
  }

  async function listSubmissions(
    actor: CodingActor,
    assignmentId: string,
    source?: "editor" | "website",
  ) {
    const assignment = await requireAssignment(assignmentId);
    await requireLessonAccess(actor, assignment);
    const rows = await repo.listSubmissions(database, {
      userId: actor.id,
      assignmentId,
      source,
      limit: SUBMISSION_HISTORY_LIMIT,
    });
    return {
      submissions: rows.map(presentSubmission),
    };
  }

  /** The solution, when the lesson's rule allows it; the view is recorded. */
  async function solution(
    actor: CodingActor,
    assignmentId: string,
    options: { preview?: boolean } = {},
  ) {
    const live = options.preview
      ? undefined
      : await repo.findAssignment(database, assignmentId);
    if (!live) {
      // Staff previewing the newest version: its editorial, not recorded.
      const row = await repo.findAssignmentRow(database, assignmentId);
      if (!row) throw CodingErrors.assignmentNotFound();
      const { isManager } = await requireLessonAccess(actor, row);
      if (!isManager) throw CodingErrors.assignmentNotFound();
      const version = await repo.findLatestVersion(database, row.exercise_id);
      if (!version) throw CodingErrors.assignmentNotFound();
      const content = readContent(version);
      return {
        files: content.solutionFiles.map((file) => ({
          path: file.path,
          content: file.content,
        })),
        editorial: content.editorial,
        state: { ...presentState(row, null), solutionAvailable: true },
      };
    }
    const assignment = live;
    const { isManager } = await requireLessonAccess(actor, assignment);
    const current = await repo.findLearnerState(
      database,
      actor.id,
      assignmentId,
    );
    if (!isManager && !solutionAllowed(assignment, current ?? null))
      throw new AppError(
        403,
        "CODING_SOLUTION_LOCKED",
        assignment.solution_policy === "never"
          ? "This exercise's solution is not shared."
          : assignment.solution_policy === "after_pass"
            ? "The solution opens once you pass."
            : `The solution opens after ${assignment.solution_after_failed_submits} attempts, or once you pass.`,
      );
    const { content } = await loadVersion(assignment.exercise_version_id);
    const state = await withLocalCommit(database, (trx) =>
      repo.recordSolutionView(trx, {
        userId: actor.id,
        assignmentId,
        now: new Date(),
      }),
    );
    return {
      files: content.solutionFiles.map((file) => ({
        path: file.path,
        content: file.content,
      })),
      editorial: content.editorial,
      state: presentState(assignment, state),
    };
  }

  /** Every course with practice that this learner can open, and its lessons. */
  async function openPracticeCourses(actor: CodingActor) {
    const courseIds = await repo.listCoursesWithPractice(database);
    const opened = await Promise.all(
      courseIds.map(async (courseId) => {
        try {
          return { courseId, open: await practisableLessons(actor, courseId) };
        } catch {
          return null; // not open to this learner (unpublished, no access)
        }
      }),
    );
    return opened.filter(
      (entry): entry is { courseId: string; open: Set<string> | null } =>
        entry !== null && (entry.open === null || entry.open.size > 0),
    );
  }

  /**
   * The learner's practice at a glance: solved by difficulty against what
   * they can open, streak and calendar (their time zone), recent submits.
   * For one course, or for all of them.
   */
  async function stats(
    actor: CodingActor,
    courseId: string | null,
  ): Promise<CodingPracticeStats> {
    const courses = courseId
      ? [{ courseId, open: await practisableLessons(actor, courseId) }]
      : await openPracticeCourses(actor);
    const ids = courses.map((entry) => entry.courseId);
    const openByCourse = new Map(
      courses.map((entry) => [entry.courseId, entry.open]),
    );
    const [assignments, states, timeZone] = await Promise.all([
      repo.listPublishedAssignments(database, ids),
      repo.listMyStates(database, actor.id),
      activityCredit.timeZone(database, actor.id),
    ]);
    const visible = assignments.filter((row) => {
      const open = openByCourse.get(row.course_id);
      return open === null || Boolean(open?.has(row.lesson_id));
    });
    const byId = new Map(visible.map((row) => [row.id, row]));
    const counts = () => ({ easy: 0, medium: 0, hard: 0 });
    const available = counts();
    const solved = counts();
    for (const row of visible) available[row.difficulty] += 1;
    let attempted = 0;
    let activeSeconds = 0;
    for (const state of states) {
      if (courseId && state.course_id !== courseId) continue;
      activeSeconds += state.active_seconds ?? 0;
      const row = byId.get(state.assignment_id);
      if (!row) continue;
      if (state.first_passed_at) solved[row.difficulty] += 1;
      else if ((state.attempts_count ?? 0) > 0) attempted += 1;
    }
    const [calendar, recent] = await Promise.all([
      repo.listSubmissionDays(database, {
        userId: actor.id,
        timeZone,
        courseId,
      }),
      repo.listRecentSubmissions(database, {
        userId: actor.id,
        courseId,
        limit: 10,
      }),
    ]);
    return {
      solved,
      available,
      attempted,
      submissions: calendar.reduce((sum, day) => sum + day.submissions, 0),
      activeMinutes: Math.round(activeSeconds / 60),
      streak: streakOf(
        calendar.map((day) => day.date),
        localDate(new Date(), timeZone),
      ),
      calendar,
      recent: recent.map((row) => ({
        assignmentId: row.assignment_id,
        courseId: row.course_id,
        title: row.title,
        difficulty: row.difficulty,
        passed: row.passed,
        createdAt: row.created_at.toISOString(),
      })),
      timeZone,
    };
  }

  /** The learner's courses with practice, for the Coding Lab home. */
  async function practiceCourses(
    actor: CodingActor,
  ): Promise<PracticeCoursesResponse> {
    const courses = await openPracticeCourses(actor);
    const ids = courses.map((entry) => entry.courseId);
    const [assignments, states] = await Promise.all([
      repo.listPublishedAssignments(database, ids),
      repo.listMyStates(database, actor.id),
    ]);
    const stateById = new Map(states.map((row) => [row.assignment_id, row]));
    const rows = await Promise.all(
      courses.map(async ({ courseId, open }) => {
        const course = await courseService.findCourseById(courseId);
        if (!course) return null;
        const mine = assignments.filter(
          (row) =>
            row.course_id === courseId &&
            (open === null || open.has(row.lesson_id)),
        );
        let solvedCount = 0;
        let attemptedCount = 0;
        let last: Date | null = null;
        for (const row of mine) {
          const state = stateById.get(row.id);
          if (!state) continue;
          if (state.first_passed_at) solvedCount += 1;
          else if ((state.attempts_count ?? 0) > 0) attemptedCount += 1;
          const at = state.last_activity_at ?? state.last_submitted_at;
          if (at && (!last || at > last)) last = at;
        }
        return {
          courseId,
          slug: course.slug,
          title: course.title,
          thumbnailUrl: null,
          total: mine.length,
          solved: solvedCount,
          attempted: attemptedCount,
          lastActivityAt: last ? (last as Date).toISOString() : null,
        };
      }),
    );
    return {
      courses: rows
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => row.total > 0)
        .sort(
          (left, right) =>
            (right.lastActivityAt ?? "").localeCompare(
              left.lastActivityAt ?? "",
            ) || left.title.localeCompare(right.title),
        ),
    };
  }

  return {
    stats,
    practiceCourses,
    listCoursePractice,
    /** Of these courses, the ones that have any published lab. */
    coursesWithLabs: (courseIds: readonly string[]) =>
      repo.listCoursesWithAnyLab(database, courseIds),
    listLecturePractice,
    getPractice,
    editorLabFiles,
    saveDraft,
    submit,
    sendAttempt,
    getAttempt,
    finishPendingCheck,
    sealingKey,
    listSubmissions,
    solution,
  };
}

export type CodingLearnerService = ReturnType<typeof createLearnerService>;
