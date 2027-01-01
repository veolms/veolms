import crypto from "node:crypto";
import type {
  CodingDifficulty,
  CodingExercise,
  CodingExerciseKind,
  CourseCodingExercise,
  LessonNoteDoc,
  CodingAssignment,
  CreateCodingExerciseRequest,
  RestoreCodingExerciseRequest,
  PublishCodingExerciseRequest,
  UpdateCodingAssignmentPlacementRequest,
  UpdateCodingExerciseRequest,
} from "@veolms/contracts";
import type { CheckInput } from "@veolms/code-checker";
import { noteLinkRefs } from "@veolms/lesson-notes";
import { RESTORE_REFUSALS } from "@veolms/contracts";
import { config } from "../../../config.ts";
import { AppError } from "../../../lib/errors.ts";
import { getCourseForRestore } from "../../courses/shared/courses.utils.ts";
import { buildCheckInput } from "../check/check-input.ts";
import {
  CheckUnavailableError,
  getCodeCheckRunner,
} from "../check/check-runner.ts";
import * as repo from "../shared/coding.repository.ts";
import {
  presentAssignment,
  presentVersion,
  readContent,
  type VersionRow,
} from "../shared/coding.presenters.ts";
import {
  hasTests,
  suiteHash,
  templateFor,
  testsFormatFor,
  withoutAnswers,
  type CodingContent,
} from "../shared/coding.suite.ts";
import {
  assertCanManageCourse,
  CodingErrors,
  requireAcademyId,
  type CodingActor,
  type CodingServiceOptions,
} from "../shared/coding.types.ts";
import {
  generatedCases,
  judgeSlowRun,
  judgeSolutionRuns,
  setupProblems,
} from "./generated-cases.ts";

type ExerciseRow = NonNullable<Awaited<ReturnType<typeof repo.findExercise>>>;

const contentKeys = [
  "statement",
  "starterFiles",
  "solutionFiles",
  "entry",
  "tests",
  "hints",
  "settings",
  "editorial",
  "slowSolutionFiles",
] as const;

/** Everything a new question starts with (a blank one, or the AI's). */
export interface NewExercise {
  lessonId: string;
  title: string;
  kind: CodingExerciseKind;
  difficulty: CodingDifficulty;
  estimatedMinutes: number;
  topics: string[];
  content: CodingContent;
  createdWithAi: boolean;
  /** Lives only in the lesson's notes (then it is never required). */
  noteOnly?: boolean;
}

/** Lab ids that a note's blocks link to, wherever they sit in the note. */
export function labIdsInNote(doc: unknown): string[] {
  try {
    return noteLinkRefs(doc as LessonNoteDoc)
      .filter((ref) => ref.kind === "lab")
      .map((ref) => ref.id);
  } catch {
    return []; // a note saved under an older shape links nothing we can read
  }
}

/**
 * What stops a version from being published. Drafts may be incomplete while
 * the author works. Tests are optional (practice without them is allowed);
 * when there are tests, they need a solution that passes them.
 */
export function publishProblems(
  kind: CodingExerciseKind,
  content: CodingContent,
): string[] {
  const problems: string[] = [];
  const testsWritten = hasTests(content.tests);
  const visible = content.starterFiles.filter((file) => !file.hidden);
  const paths = new Set(content.starterFiles.map((file) => file.path));
  if (!content.statement.trim()) problems.push("Write the problem statement.");
  if (visible.length === 0)
    problems.push("Add at least one starter file the learner can see.");
  if (!paths.has(content.entry.file))
    problems.push(
      `The entry file ${content.entry.file} is not a starter file.`,
    );
  if (content.tests.format !== testsFormatFor(kind))
    problems.push("The tests do not match this kind of exercise.");
  if (kind === "function" && content.tests.format === "cases" && testsWritten) {
    if (!content.entry.name) problems.push("Name the function the tests call.");
    if (content.tests.cases.every((test) => test.hidden))
      problems.push(
        content.tests.cases.every((test) => test.generate)
          ? "Big tests stay hidden: add at least one normal test the learner can see."
          : "Show at least one test case to the learner.",
      );
    const ids = new Set(content.tests.cases.map((test) => test.id));
    if (ids.size !== content.tests.cases.length)
      problems.push("Two test cases share an id.");
  }
  if (kind === "web" && !content.entry.file.endsWith(".html"))
    problems.push("A web exercise starts from an .html file.");
  if (kind === "react" && !/\.(jsx|tsx|js|ts)$/.test(content.entry.file))
    problems.push("A React exercise starts from a .jsx or .tsx file.");
  if (kind === "node" && !/\.(js|cjs|mjs|ts)$/.test(content.entry.file))
    problems.push("A Node.js exercise starts from a .js or .ts file.");
  return problems;
}

function refuse(problems: string[]): void {
  if (problems.length > 0)
    throw new AppError(400, "CODING_INCOMPLETE", problems.join(" "));
}

/**
 * A lab with generated tests is run here, on the server: its answer (twice) for
 * each right answer, then its slow answer, which must run out of time. Answers
 * the author sent are thrown away. The tests come back with their answers.
 */
export async function answerBigTests(
  kind: CodingExerciseKind,
  draft: CodingContent,
): Promise<CodingContent> {
  const content = { ...draft, tests: withoutAnswers(draft.tests) };
  refuse(setupProblems(kind, content));
  const runner = getCodeCheckRunner(config);
  if (content.tests.format !== "cases" || !runner.report)
    throw new AppError(
      400,
      "CODING_INCOMPLETE",
      "This server does not run lab code, so a lab with big tests cannot be published here.",
    );
  const run = async (input: CheckInput) => {
    try {
      return await runner.report!(input);
    } catch (error) {
      if (!(error instanceof CheckUnavailableError)) throw error;
      throw new AppError(
        503,
        "CODING_CHECK_UNAVAILABLE",
        "The code checker did not answer. Publish again in a moment.",
      );
    }
  };
  const { cases } = content.tests;
  const solution: CheckInput = {
    ...buildCheckInput("function", content, content.solutionFiles),
    capture: true,
  };
  const judged = judgeSolutionRuns(
    cases,
    await run(solution),
    await run(solution),
  );
  refuse(judged.problems);
  const answered = cases.map((test) =>
    test.generate ? { ...test, answer: judged.answers.get(test.id)! } : test,
  );
  const tests = { format: "cases" as const, cases: answered };
  const slow = buildCheckInput(
    "function",
    {
      ...content,
      tests: { ...tests, cases: generatedCases({ ...content, tests }) },
    },
    content.slowSolutionFiles ?? [],
  );
  refuse(judgeSlowRun(cases, await run(slow)));
  return { ...content, tests };
}

export function createAuthoringService(options: CodingServiceOptions) {
  const { database, courseService } = options;

  async function requireCourse(courseId: string) {
    const course = await courseService.findCourseById(courseId);
    if (!course || course.deleted_at)
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
    return course;
  }

  /** An exercise, if the actor may work on its course. */
  async function requireExercise(
    actor: CodingActor,
    exerciseId: string,
    permission: "coding.read" | "coding.manage",
  ) {
    const exercise = await repo.findExercise(database, exerciseId);
    if (!exercise) throw CodingErrors.exerciseNotFound();
    const course = await courseService.findCourseById(exercise.course_id);
    if (!course || course.deleted_at) throw CodingErrors.exerciseNotFound();
    await assertCanManageCourse(database, actor, course, permission);
    return exercise;
  }

  const requireReadable = (actor: CodingActor, exerciseId: string) =>
    requireExercise(actor, exerciseId, "coding.read");
  const requireEditable = (actor: CodingActor, exerciseId: string) =>
    requireExercise(actor, exerciseId, "coding.manage");

  async function requireLatest(exerciseId: string) {
    const latest = await repo.findLatestVersion(database, exerciseId);
    if (!latest) throw CodingErrors.exerciseNotFound();
    return latest;
  }

  async function present(exercise: ExerciseRow): Promise<CodingExercise> {
    const [latest, versions, assignments] = await Promise.all([
      requireLatest(exercise.id),
      repo.listVersions(database, exercise.id),
      repo.listLinksByExercise(database, exercise.id),
    ]);
    // Lecture links only; the course-wide entry is implied by the course.
    const lectureLinks = assignments.filter(
      (item): item is typeof item & { lesson_id: string } =>
        item.lesson_id !== null,
    );
    const placed = await Promise.all(
      lectureLinks.map(async (assignment) => {
        const [course, lesson] = await Promise.all([
          courseService.findCourseById(assignment.course_id),
          courseService.findLessonById(
            assignment.course_id,
            assignment.lesson_id,
          ),
        ]);
        return {
          ...presentAssignment(assignment),
          courseTitle: course?.title ?? "Deleted course",
          lessonTitle: lesson?.title ?? "Deleted lesson",
        };
      }),
    );
    return {
      id: exercise.id,
      title: exercise.title,
      kind: exercise.kind,
      difficulty: exercise.difficulty,
      estimatedMinutes: exercise.estimated_minutes,
      status: exercise.status,
      topics: exercise.topics ?? [],
      createdWithAi: exercise.created_with_ai ?? false,
      editable: presentVersion(latest),
      versions: versions.map((version) => ({
        id: version.id,
        versionNumber: version.version_number,
        publishedAt: version.published_at?.toISOString() ?? null,
      })),
      assignments: placed,
      updatedAt: exercise.updated_at.toISOString(),
    };
  }

  /** The course's exercises for the Practice panel, with their lectures. */
  async function listCourse(
    actor: CodingActor,
    courseId: string,
  ): Promise<CourseCodingExercise[]> {
    const course = await requireCourse(courseId);
    await assertCanManageCourse(database, actor, course, "coding.read");
    const [rows, links, notes] = await Promise.all([
      repo.listCourseExercises(database, courseId),
      repo.listCourseLinks(database, courseId),
      repo.listCourseNoteDocs(database, courseId),
    ]);
    // Per lesson: the labs its draft note or its published note links.
    const linked = new Map<string, Set<string>>();
    for (const note of notes) {
      linked.set(
        note.lesson_id,
        new Set([
          ...labIdsInNote(note.doc),
          ...labIdsInNote(note.published_doc),
        ]),
      );
    }
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      kind: row.kind,
      difficulty: row.difficulty,
      estimatedMinutes: row.estimated_minutes,
      status: row.status,
      latestPublishedVersion: row.latest_published,
      hasUnpublishedChanges:
        row.latest_published === null ||
        row.latest_version > row.latest_published,
      lectures: links
        .filter((link) => link.exercise_id === row.id)
        .map((link) => ({
          assignmentId: link.id,
          lessonId: link.lesson_id,
          lessonTitle: link.lesson_title,
          noteOnly: link.note_only,
          linkedFromNote: linked.get(link.lesson_id)?.has(link.id) ?? false,
        })),
      updatedAt: row.updated_at.toISOString(),
    }));
  }

  /** A new, blank question on one lecture of a course. */
  async function create(
    actor: CodingActor,
    courseId: string,
    payload: CreateCodingExerciseRequest,
  ): Promise<CodingExercise> {
    return await createExercise(actor, courseId, {
      lessonId: payload.lessonId,
      title: payload.title,
      kind: payload.kind,
      difficulty: payload.difficulty ?? "easy",
      estimatedMinutes: payload.estimatedMinutes ?? 10,
      topics: [],
      content: templateFor(payload.kind, payload.language ?? "javascript"),
      createdWithAi: false,
      noteOnly: payload.noteOnly ?? false,
    });
  }

  /** A new draft question with the given content, on its lecture. */
  async function createExercise(
    actor: CodingActor,
    courseId: string,
    fresh: NewExercise,
  ): Promise<CodingExercise> {
    await requireManagedLesson(actor, courseId, fresh.lessonId);
    const academyId = await requireAcademyId(options);
    const id = crypto.randomUUID();
    const now = new Date();
    await database.transaction().execute(async (trx) => {
      await repo.insertExercise(trx, {
        id,
        academy_id: academyId,
        course_id: courseId,
        creator_id: actor.id,
        title: fresh.title,
        kind: fresh.kind,
        difficulty: fresh.difficulty,
        estimated_minutes: fresh.estimatedMinutes,
        topics: fresh.topics,
        created_with_ai: fresh.createdWithAi,
        status: "draft",
        created_at: now,
        updated_at: now,
        deleted_at: null,
      });
      await repo.insertVersion(
        trx,
        versionValues(
          crypto.randomUUID(),
          id,
          1,
          fresh.kind,
          fresh.content,
          now,
        ),
      );
      // On its lecture from the start: learners see it there once it is
      // published.
      await repo.insertAssignment(trx, {
        id: crypto.randomUUID(),
        exercise_id: id,
        exercise_version_id: null,
        course_id: courseId,
        lesson_id: fresh.lessonId,
        required: false,
        note_only: fresh.noteOnly ?? false,
        // The editorial opens after three failed submits or a pass; the
        // author can change it.
        solution_policy: "after_failed_submits",
        solution_after_failed_submits: 3,
        created_at: now,
        updated_at: now,
      });
    });
    return await present((await repo.findExercise(database, id))!);
  }

  function versionValues(
    id: string,
    exerciseId: string,
    versionNumber: number,
    kind: CodingExerciseKind,
    content: CodingContent,
    now: Date,
  ) {
    return {
      id,
      exercise_id: exerciseId,
      version_number: versionNumber,
      statement: content.statement,
      starter_files: repo.toJson(content.starterFiles),
      solution_files: repo.toJson(content.solutionFiles),
      entry: repo.toJson(content.entry),
      tests: repo.toJson(content.tests),
      hints: repo.toJson(content.hints),
      settings: repo.toJson(content.settings),
      editorial: content.editorial,
      slow_solution_files: repo.toJson(content.slowSolutionFiles ?? []),
      suite_hash: suiteHash(kind, content),
      validated_at: null,
      published_at: null,
      created_at: now,
      updated_at: now,
    };
  }

  async function get(actor: CodingActor, exerciseId: string) {
    return await present(await requireReadable(actor, exerciseId));
  }

  /**
   * Saves the author's edits. Exercise details change in place; content
   * goes to the draft version, which is created from the newest version
   * when that one is already published (published versions never change).
   */
  async function update(
    actor: CodingActor,
    exerciseId: string,
    payload: UpdateCodingExerciseRequest,
  ) {
    const exercise = await requireEditable(actor, exerciseId);
    const now = new Date();
    const touchesContent = contentKeys.some(
      (key) => payload[key] !== undefined,
    );
    if (payload.tests && payload.tests.format !== testsFormatFor(exercise.kind))
      throw new AppError(
        400,
        "CODING_TESTS_FORMAT",
        exercise.kind === "function"
          ? "A JavaScript function exercise uses a table of test cases."
          : "This exercise uses a test file.",
      );
    await database.transaction().execute(async (trx) => {
      await repo.updateExercise(trx, exerciseId, {
        title: payload.title,
        difficulty: payload.difficulty,
        estimated_minutes: payload.estimatedMinutes,
        topics: payload.topics,
        updated_at: now,
      });
      if (
        payload.solutionPolicy !== undefined ||
        payload.solutionAfterFailedSubmits !== undefined
      )
        await repo.updateSolutionPolicy(trx, exerciseId, {
          solution_policy: payload.solutionPolicy,
          solution_after_failed_submits: payload.solutionAfterFailedSubmits,
          updated_at: now,
        });
      if (!touchesContent) return;
      const latest = await repo.findLatestVersion(trx, exerciseId);
      if (!latest) throw CodingErrors.exerciseNotFound();
      const merged = mergeContent(readContent(latest), payload);
      if (latest.published_at) {
        await repo.insertVersion(
          trx,
          versionValues(
            crypto.randomUUID(),
            exerciseId,
            latest.version_number + 1,
            exercise.kind,
            merged,
            now,
          ),
        );
      } else {
        const values = versionValues(
          latest.id,
          exerciseId,
          latest.version_number,
          exercise.kind,
          merged,
          now,
        );
        await repo.updateVersion(trx, latest.id, {
          statement: values.statement,
          starter_files: values.starter_files,
          solution_files: values.solution_files,
          entry: values.entry,
          tests: values.tests,
          hints: values.hints,
          settings: values.settings,
          editorial: values.editorial,
          slow_solution_files: values.slow_solution_files,
          suite_hash: values.suite_hash,
          validated_at: null,
          updated_at: now,
        });
      }
    });
    return await present((await repo.findExercise(database, exerciseId))!);
  }

  function mergeContent(
    current: CodingContent,
    payload: UpdateCodingExerciseRequest,
  ): CodingContent {
    const tests = payload.tests ?? current.tests;
    return {
      statement: payload.statement ?? current.statement,
      starterFiles: payload.starterFiles ?? current.starterFiles,
      solutionFiles: payload.solutionFiles ?? current.solutionFiles,
      entry: payload.entry ?? current.entry,
      // A script's found tests are set at publish; an edit clears them.
      tests:
        tests.format === "script" && payload.tests
          ? { ...tests, tests: [] }
          : tests,
      hints: payload.hints ?? current.hints,
      settings: payload.settings ?? current.settings,
      editorial: payload.editorial ?? current.editorial,
      slowSolutionFiles:
        payload.slowSolutionFiles ?? current.slowSolutionFiles ?? [],
    };
  }

  /**
   * Publishes the draft. The author's browser ran the suite against the
   * solution (must pass) and the starter (must fail at least one test); the
   * report names the fingerprint it ran, which must be the draft's.
   */
  async function publish(
    actor: CodingActor,
    exerciseId: string,
    report: PublishCodingExerciseRequest,
  ) {
    const exercise = await requireEditable(actor, exerciseId);
    const latest = await requireLatest(exerciseId);
    if (latest.published_at)
      throw new AppError(
        409,
        "CODING_NOTHING_TO_PUBLISH",
        `Version ${latest.version_number} is already published. Make a change first.`,
      );
    if (report.suiteHash !== latest.suite_hash)
      throw new AppError(
        409,
        "CODING_SUITE_CHANGED",
        "The tests changed after you validated. Validate again, then publish.",
      );
    const testsWritten = hasTests(readContent(latest).tests);
    let content = readContent(latest);
    if (content.tests.format === "script" && testsWritten) {
      const found = report.scriptTests ?? [];
      if (found.length === 0)
        throw new AppError(
          400,
          "CODING_NO_TESTS",
          "Validation found no tests. Add test(...) calls to the test file.",
        );
      if (new Set(found.map((test) => test.id)).size !== found.length)
        throw new AppError(
          400,
          "CODING_DUPLICATE_TESTS",
          "Two tests have the same name. Give each test its own name.",
        );
      if (found.every((test) => test.hidden))
        throw new AppError(
          400,
          "CODING_ALL_HIDDEN",
          "Show at least one test to the learner.",
        );
      content = { ...content, tests: { ...content.tests, tests: found } };
    }
    refuse(publishProblems(exercise.kind, content));
    const big = generatedCases(content).length > 0;
    if (big) content = await answerBigTests(exercise.kind, content);
    const now = new Date();
    await database.transaction().execute(async (trx) => {
      // The server runs above take a while: an edit saved meanwhile must not
      // be published with the answers of what was run.
      if (big) {
        const current = await repo.findLatestVersion(trx, exerciseId);
        if (current?.updated_at.getTime() !== latest.updated_at.getTime())
          throw new AppError(
            409,
            "CODING_SUITE_CHANGED",
            "The lab changed while it was being checked. Publish again.",
          );
      }
      await repo.updateVersion(trx, latest.id, {
        tests: repo.toJson(content.tests),
        suite_hash: suiteHash(exercise.kind, content),
        validated_at: now,
        published_at: now,
        updated_at: now,
      });
      await repo.updateExercise(trx, exerciseId, {
        status: "published",
        updated_at: now,
      });
      // Its lecture shows this version from now on.
      await repo.pinAssignments(trx, exerciseId, latest.id, now);
    });
    return await present((await repo.findExercise(database, exerciseId))!);
  }

  /** Deletes an exercise, unless learners have practised it or saved work on it. */
  async function remove(actor: CodingActor, exerciseId: string) {
    await requireEditable(actor, exerciseId);
    const links = await repo.listLinksByExercise(database, exerciseId);
    for (const link of links) {
      if ((await repo.countSubmissions(database, link.id)) > 0)
        throw new AppError(
          409,
          "CODING_EXERCISE_PRACTISED",
          "Learners have already practised this exercise, so it can't be deleted. Detach it from its lectures instead.",
        );
      // Deleting the placement also erases what learners saved on it.
      if (await repo.hasLearnerWork(database, link.id))
        throw new AppError(
          409,
          "CODING_HAS_LEARNER_WORK",
          "Learners have already opened or saved work on this exercise, so it can't be deleted. Detach it from its lectures instead.",
        );
    }
    const now = new Date();
    // Only `deleted_at`: nothing else on the row changes, so a restore
    // brings it back exactly as it was. Its placements stay, hidden with it
    // (every read skips a deleted lab), so a restore keeps their ids and the
    // notes that show the lab by them. Nobody has worked on them (above).
    await repo.updateExercise(database, exerciseId, { deleted_at: now });
    return { success: true as const };
  }

  /**
   * Brings a deleted lab back, placed as the page that deleted it showed it:
   * each link is checked (a lecture of the lab's course that is not deleted,
   * a version of this lab). A placement `remove` kept on the same lecture
   * comes back with its id; a new one takes the page's id when it is free,
   * so notes that show the lab by it still do; kept placements the page did
   * not send go. All in one transaction. A lab that is not deleted is left
   * as it is. Learners are told nothing: no notice is sent when a lab is
   * deleted either.
   */
  async function restore(
    actor: CodingActor,
    exerciseId: string,
    payload: RestoreCodingExerciseRequest,
  ) {
    const exercise = await repo.findExerciseWithDeleted(database, exerciseId);
    if (!exercise) throw CodingErrors.exerciseNotFound();
    // Permission first; a deleted course answers PARENT_DELETED.
    const course = await getCourseForRestore(
      database,
      exercise.course_id,
      actor.id,
      actor.roles,
      "coding.manage",
    );
    if (!exercise.deleted_at) return { success: true as const };
    const places = new Set<string | null>();
    for (const link of payload.links ?? []) {
      if (places.has(link.lessonId))
        throw new AppError(
          400,
          "CODING_RESTORE_DUPLICATE_LINK",
          "A lab is placed once on a lecture.",
        );
      places.add(link.lessonId);
      if (link.lessonId) {
        const lesson = await repo.findLessonWithDeleted(
          database,
          link.lessonId,
        );
        if (!lesson || lesson.course_id !== course.id)
          throw new AppError(404, "LESSON_NOT_FOUND", "Lecture not found.");
        if (lesson.deleted_at)
          throw new AppError(
            409,
            RESTORE_REFUSALS.parentDeleted,
            "A lecture of this lab was deleted, so it cannot be restored there.",
          );
      }
      if (link.exerciseVersionId) {
        const version = await repo.findVersion(
          database,
          link.exerciseVersionId,
        );
        if (version?.exercise_id !== exerciseId)
          throw new AppError(
            400,
            "CODING_VERSION_MISMATCH",
            "That version does not belong to this exercise.",
          );
        // Learners are served a placement's version: never a draft.
        if (!version.published_at)
          throw new AppError(
            400,
            "CODING_VERSION_NOT_PUBLISHED",
            "Only a published version can be placed on a lecture.",
          );
      }
    }
    const now = new Date();
    try {
      await restoreInTransaction(exerciseId, course.id, payload, now);
    } catch (error) {
      // Another restore took the same placement id a moment ago.
      if (isPlacementClash(error))
        throw new AppError(
          409,
          "CODING_RESTORE_CONFLICT",
          "This lab was put back elsewhere at the same moment. Reload the page and try again.",
        );
      throw error;
    }
    return { success: true as const };
  }

  async function restoreInTransaction(
    exerciseId: string,
    courseId: string,
    payload: RestoreCodingExerciseRequest,
    now: Date,
  ) {
    await database.transaction().execute(async (trx) => {
      // False when a restore sent a moment ago already did it.
      if (!(await repo.restoreExercise(trx, exerciseId))) return;
      const kept = new Map(
        (await repo.listLinksByExercise(trx, exerciseId)).map((row) => [
          row.lesson_id,
          row,
        ]),
      );
      // Every lecture the lab will be on when this commits: the ones sent, or
      // the ones it kept when none were sent. Each is locked, so a delete of
      // it that is in flight is waited for, and then seen.
      const placed = payload.links
        ? payload.links.map((link) => link.lessonId)
        : [...kept.keys()];
      for (const lessonId of placed) {
        if (lessonId && !(await repo.lockLiveLesson(trx, lessonId)))
          throw new AppError(
            409,
            RESTORE_REFUSALS.parentDeleted,
            "A lecture of this lab was deleted, so it cannot be restored there.",
          );
      }
      for (const link of payload.links ?? []) {
        const row = kept.get(link.lessonId);
        if (row) {
          kept.delete(link.lessonId);
          // Turning a placement learners submitted on into notes-only would
          // take it out of their lab lists: refused, as the Move button does.
          if (link.noteOnly && !row.note_only) {
            await repo.lockAssignment(trx, row.id);
            if ((await repo.countSubmissions(trx, row.id)) > 0)
              throw new AppError(
                409,
                "NOTE_ONLY_HAS_SUBMISSIONS",
                "Learners have already submitted this lab, so it cannot move to the notes only.",
              );
          }
          await repo.updateAssignment(trx, row.id, {
            exercise_version_id: link.exerciseVersionId,
            required: link.required,
            note_only: link.noteOnly,
            solution_policy: link.solutionPolicy,
            solution_after_failed_submits: link.solutionAfterFailedSubmits,
            updated_at: now,
          });
          continue;
        }
        const id =
          link.id && !(await repo.assignmentIdTaken(trx, link.id))
            ? link.id
            : crypto.randomUUID();
        await repo.insertAssignment(trx, {
          id,
          exercise_id: exerciseId,
          exercise_version_id: link.exerciseVersionId,
          course_id: courseId,
          lesson_id: link.lessonId,
          required: link.required,
          note_only: link.noteOnly,
          solution_policy: link.solutionPolicy,
          solution_after_failed_submits: link.solutionAfterFailedSubmits,
          created_at: now,
          updated_at: now,
        });
      }
      // Placed nowhere else, as the page showed it. A restore sent without
      // links leaves the placements as they are.
      if (!payload.links) return;
      for (const row of kept.values()) {
        // Deleting a placement erases what learners saved on it. Its row is
        // locked first, so a save that is still on its way either lands
        // before this check or waits for the delete and is refused.
        await repo.lockAssignment(trx, row.id);
        if (
          (await repo.countSubmissions(trx, row.id)) > 0 ||
          (await repo.hasLearnerWork(trx, row.id))
        )
          throw new AppError(
            409,
            "CODING_HAS_LEARNER_WORK",
            "Learners have opened or saved work on a placement this restore would remove, so it was not restored. Reload the page and try again.",
          );
        await repo.deleteAssignment(trx, row.id);
      }
    });
  }

  /**
   * Moves a lab between the lesson's lab list and its notes only. Turning
   * note-only on is refused once anyone has submitted it, so nobody's lab
   * count changes under them. Either way it ends up not required, as a new
   * lab is.
   */
  async function updatePlacement(
    actor: CodingActor,
    assignmentId: string,
    payload: UpdateCodingAssignmentPlacementRequest,
  ): Promise<CodingAssignment> {
    const assignment = await repo.findAssignmentRow(database, assignmentId);
    if (!assignment) throw CodingErrors.assignmentNotFound();
    const course = await requireCourse(assignment.course_id);
    await assertCanManageCourse(database, actor, course, "coding.manage");
    if (assignment.lesson_id === null) throw CodingErrors.assignmentNotFound();
    const changed = await repo.updateAssignmentPlacement(
      database,
      assignmentId,
      payload.noteOnly,
      new Date(),
    );
    // Already note-only stays so, even with submissions.
    if (!changed && !(payload.noteOnly && assignment.note_only)) {
      throw new AppError(
        409,
        "NOTE_ONLY_HAS_SUBMISSIONS",
        "Learners have already submitted this lab, so it cannot move to the notes only.",
      );
    }
    const live = await repo.findAssignment(database, assignmentId);
    return presentAssignment(
      live ?? {
        ...assignment,
        note_only: payload.noteOnly,
        required: false,
        version_number: null,
      },
    );
  }

  async function requireManagedLesson(
    actor: CodingActor,
    courseId: string,
    lessonId: string,
  ) {
    const course = await requireCourse(courseId);
    await assertCanManageCourse(database, actor, course, "coding.manage");
    const lesson = await courseService.findLessonById(courseId, lessonId);
    if (!lesson)
      throw new AppError(404, "LESSON_NOT_FOUND", "Lecture not found.");
    return { course, lesson };
  }

  return {
    listCourse,
    create,
    createExercise,
    updatePlacement,
    requireManagedLesson,
    requireEditable,
    get,
    update,
    publish,
    remove,
    restore,
  };
}

export type CodingAuthoringService = ReturnType<typeof createAuthoringService>;
export type { VersionRow };

/** Postgres unique_violation on a lab placement's id. */
function isPlacementClash(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "23505" &&
    (error as { constraint?: unknown }).constraint === "coding_assignments_pkey"
  );
}
